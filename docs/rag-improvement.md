# Improving the coach's search: the test and the plan

Written December 26, 2026. This file describes how the search is measured, what it does today, and in which order to try changes. Nothing here changed how the app searches. How the search works is in [research-index.md](./research-index.md).

**State:** all 196 development questions in scope are labelled on today's 233 works, and the [baseline](#baseline-the-shipped-search) is measured. No test question has a label. Before the larger collection is scored, its new passages have to be judged ([how many](#what-is-still-to-be-judged)).

## The test

| Part | Content |
|---|---|
| Questions | 357 in English, written for this test in the words of users: 327 in scope, 30 out of scope. The 177 newest cover the 83 topics of the collection; the 150 older ones have 19 coarser topic names, so the files hold 95 names in all |
| Split | Development 196 + 18, test 131 + 12, fixed by a hash inside each topic |
| Searches | What the coach's planner really sent for each question, asked once with the app's prompt and `gemini-3.5-flash-lite`, for a user with an empty profile |
| Evidence | Exact sentences and the file of the work, with a grade: 2 answers the question by itself, 1 only helps |
| Files | [`web/lib/ai/eval/retrieval/`](../web/lib/ai/eval/retrieval/) |

The app does not search with the user's question. The planner writes a query, so the queries are stored and used by default (`--query user` takes the question itself). In the development part it wrote none for 7 questions in scope, 2 of them with an answer in the collection. Those are searched as typed and are part of all scores; only the table of causes names them apart. It searched for 4 of the 18 questions out of scope.

### Labels

- **Pooling.** For each question the first passages of several searches were put together: the shipped one, vectors alone, BM25 alone as the app does it and with plain lower-case words, two other weights, the user's own words, and a local model (`bge-large-en-v1.5`). In this first round, for 45 questions, the shipped search gave 8 passages and each other search 2 (552 judgements).
- **Second round, for all 196 questions:** the first 10 passages of the shipped search, of its vectors alone, of BM25 as the app does it and without case and punctuation, and of the vectors of Qwen3-Embedding 0.6B and 4B. Without what was judged before, that was 5,130 pairs of a question and a passage, on 2,251 passages.
- **Read without hints.** The passages were shuffled and shown without the search that found them, or any score. Claude read them: Opus in the first round, Sonnet in the second. In long passages, long sentences were shown cut.
- **Quotes, not passage numbers.** A passage holds the evidence when it is from the same work and has at least 70% of the quote's words in one run. The labels therefore stay valid when the passages are cut in another way.
- **Read twice.** 60 of 552 judgements (10.9%), drawn at random, were made again without looking at the first grades. 55 got the same grade (kappa 0.87); evidence or none agreed in 59 (kappa 0.97), answer or not in 56 (kappa 0.83). All five changes went up: the second reading was more generous. It was the same judge on the same day, and a few of the passages had been on screen shortly before, so this shows consistency, not that the labels are right.
- **Corrected after a review.** Another model checked 19 labels and doubted three. All other grade 1 labels were then read once more with one rule: the quote itself has to say something about what was asked. Eight quotes were taken out (`r010`, `r022`, `r032`, `r104`, `r124`, `r138`, `r140`, `r145`), and one of `r032` went from 2 to 1, because it answers only for one group of players. The second reading had confirmed the wrong quote of `r140`, which shows what agreement with oneself is worth. The second reading was left as it was. `pool.ts agreement` counts both rounds together.
- **Sonnet was tried out first,** on 240 pairs that Opus had graded, without seeing those grades. It gave the same grade to 85% (kappa 0.73), and agreed on evidence or none for 93% (kappa 0.84). Almost all differences were one grade, 30 up and 6 down. So the rules were made stricter at those borders before it judged the rest.
- **A tenth was judged again.** Opus read 516 of the 5,130 pairs, drawn at random from 29 of the 30 sheets, before seeing any of Sonnet's grades for them:

| Second round | Agreement | Kappa |
|---|---:|---:|
| Same grade (0, 1 or 2) | 90.7% | 0.76 |
| Evidence or none | 93.0% | 0.81 |
| Answer or not | 97.7% | 0.81 |

  No pair was an answer for one and nothing for the other. Of the 48 differences, 28 were graded higher by Sonnet and 20 by Opus. Most are about whether a sentence still helps a little. The first grades were kept. Both judges are models of one family, so this shows that the rules can be followed, not that the labels are right.
- **The result:** 1,674 pieces of evidence, 573 of them answers. 117 questions have an answer, 54 only help, 25 have nothing.

What nobody has read is not evidence of anything. The runner counts it as wrong in the scores, and always prints how much of it there is. When a new search shows much more of it than the old one, judge first and compare then.

### Judging again when the collection grows

`show` leaves out every passage that was read for the question before, also under a new cut, so only new candidates have to be read. It knows them by the text of the index they were read in: the shipped one and `--index` always count, name any other with `--judged <folder>`.

```sh
cd web
npx tsx lib/ai/eval/retrieval/pool.ts show --index <folder> --ids r001,r003 --out <sheet.txt>
npx tsx lib/ai/eval/retrieval/pool.ts take --index <folder> --sheet <sheet.txt> --answers <answers.txt>
```

For a baseline, `show --first 10 --models <folder,...>` takes the first 10 of each search. The format of the answers is at the top of [`pool.ts`](../web/lib/ai/eval/retrieval/pool.ts). `take` only adds; an answer taken by mistake has to be removed from the file by hand.

### Rules for the test part

1. Choose settings on the development part only. The runner lists single misses only there.
2. Open the test part once for each final candidate, and write the date and result here. Do not change the candidate afterwards.
3. The files are frozen by their SHA-256 (with LF line ends); a unit test compares it with this page.

| File | SHA-256 |
|---|---|
| `questions.test.json` | `8c0fa8f6fc64108f72ab24f4333f6354a15c6ad4d3026aa63459abf9258ab1b4` |
| `judgements.test.json` | not made yet |

Opened so far: never. There are no test labels, so there is no test baseline yet.

**The question file was changed once after it was frozen**, on December 26 and 27, 2026: 71 questions were added to its 60 in scope. That was fair only because no test question had a label and no search result of the test part had been looked at. All 177 new questions were written and split before any of them was searched, by the same draw ([`add.ts`](../web/lib/ai/eval/retrieval/add.ts)), and no older question moved. The hash changed a last time when the planner's searches for the last 45 were stored; no question changed. `add.ts` refuses to run once there are test labels.

## Running it

No key and no network are needed. One setting takes about 2 seconds, 4 with the comparison; with 52,832 made-up passages it took 33 seconds, and four nested sizes 46 seconds.

```sh
cd web
npx tsx lib/ai/eval/retrieval/run.ts --causes                 # the shipped search
npx tsx lib/ai/eval/retrieval/run.ts --weight 0.7 --limit 24000
npx tsx lib/ai/eval/retrieval/run.ts --index <folder> --embed <query vectors of its model>
npx tsx lib/ai/eval/retrieval/run.ts --index <folder> --sizes <sizes.json, or the manifest.csv of the collection>
```

It reports hit and recall at 1, 3, 5, 8 and 10, MRR, and nDCG at 5 and 10, each with its 95% interval. `--groups` adds the scores by area and by wording. For **what the model reads** under the character limit it reports the same two: `read hit` (is an answer among it) and `read recall` (how much of all known evidence).

- **Hit** asks for an answer (grade 2) when the question has one, else for any evidence. **MRR** uses the whole list that the search returns.
- **Recall** is the evidence found out of all known evidence. It cannot reach 1 in the first places when a question has many pieces.
- **nDCG** (here at 10) counts pieces of evidence, not passages. Each is discounted by the passages above it that hold nothing new of its grade or better, and the ten that count most are taken. So a perfect order scores 1, and the best possible is the same however the text is cut. This is our own variant: do not compare it with published nDCG values.

Every setting is compared with the shipped one, question by question, with a 95% bootstrap interval. `--rankings` takes an order made elsewhere, such as by a reranker. The format of an index folder is at `readCorpus` in [`data.ts`](../web/lib/ai/eval/retrieval/data.ts).

`--sizes` reports every measure for nested collections and keeps two effects apart: questions that get an answer only in the larger collection, and the evidence of the smallest one that is pushed down by the new passages.

## Baseline: the shipped search

December 27, 2026. Development part, 4,064 passages of 233 works, weight 0.5, 3, 5 or 8 passages, 12,000 characters. 171 of the 196 questions have evidence, and nothing among the first 10 or among what is read is unjudged. **This is the baseline to beat.** 95% intervals in brackets.

| Measure | At 5 | At 10 |
|---|---|---|
| Hit | 0.825 [0.766, 0.877] | 0.901 [0.854, 0.942] |
| Recall | 0.390 [0.351, 0.429] | 0.580 [0.542, 0.618] |
| nDCG | 0.490 [0.448, 0.533] | 0.456 [0.421, 0.490] |

| Measure | Value |
|---|---|
| MRR | 0.659 [0.601, 0.717] |
| **Read hit** | **0.795 [0.731, 0.854]** |
| **Read recall** | **0.331 [0.294, 0.370]** |
| Passages read, mean | 4.1 (10,995 characters) |

A hit asks for an answer when the question has one, else for help. For the 117 questions that do have an answer in the collection, one is read for 99 (85%). Of all 196 questions, that is half.

Recall is lower than in the first look at 45 questions (read recall 0.492) because the pool is deeper now: a question has 9 pieces of evidence at the median, and 26 at most. Do not compare the two.

| Questions | All | With an answer | With evidence | Read hit | Read recall | nDCG@10 |
|---|---:|---:|---:|---|---|---|
| Training | 68 | 40 | 57 | 0.825 [0.719, 0.912] | 0.359 [0.293, 0.430] | 0.470 [0.411, 0.530] |
| Food and drink | 36 | 23 | 31 | 0.839 [0.710, 0.968] | 0.341 [0.251, 0.442] | 0.466 [0.382, 0.550] |
| Supplements | 20 | 17 | 20 | 0.900 [0.750, 1.000] | 0.381 [0.311, 0.459] | 0.542 [0.479, 0.601] |
| Body weight | 20 | 15 | 20 | 0.800 [0.600, 0.950] | 0.262 [0.177, 0.367] | 0.499 [0.394, 0.608] |
| Health, recovery, special groups | 52 | 22 | 43 | 0.674 [0.535, 0.814] | 0.297 [0.219, 0.383] | 0.369 [0.303, 0.437] |
| Worded short | 16 | 11 | 15 | 0.733 [0.467, 0.933] | 0.279 [0.172, 0.410] | 0.450 [0.313, 0.587] |
| Worded in detail | 156 | 89 | 137 | 0.803 [0.737, 0.869] | 0.349 [0.306, 0.395] | 0.458 [0.420, 0.495] |
| Worded vaguely | 24 | 17 | 19 | 0.789 [0.579, 0.947] | 0.245 [0.187, 0.303] | 0.447 [0.362, 0.527] |

The groups are small and their intervals overlap, so only one thing stands out: health, recovery and special groups have the lowest scores, and only 22 of their 52 questions have an answer in the collection at all.

**Out of scope.** The search has no lower limit, so it always returns passages; only the planner keeps a question out. The best similarity separates the two groups well: median 0.596 out of scope against 0.727 for questions with evidence, and in 96% of pairs the right one is higher. Three of 18 are above the lowest 5% of the others. No threshold was chosen.

**The 37 older questions** (`old-questions.ts`), whose labels only name a work and which are searched as written: the work is among the first 10 for 36, among the first 5 for 26, and is read for 26. With 24,000 characters it is read for 33.

### Why an answer is not read

| Cause | Questions of 196 |
|---|---:|
| An answer is read | 99 (2 of them only if the planner had searched) |
| **Not in the collection:** it only helps | 54 |
| **Not in the collection:** no evidence at all | 25 |
| Planner's query off target: the user's own words read an answer | 3 |
| Found, but cut by the 12,000 characters | 5 |
| Found, but ranked too low | 6 |
| Not found by either search | 4 |

- **79 of the 97 misses are the collection's, not the search's.** "Not in the collection" means that no search had an answer among its first 10. A passage that none of them finds can still be there.
- Each miss has one cause, the first that fits in the order of the table. Of the three queries that are off target, only one loses the answer altogether (`r074`: "stronger, not bigger" became "neural adaptations"). For the other two the answer stands in place 5 and 6.
- The user's own words were not judged in full, so three is the least.
- The larger loss is a quieter one: an answer is usually read, but only a third of the known evidence is.

### What some settings do

Difference from the shipped search on the same 171 questions. In **bold** the interval does not hold zero.

| Setting | Read hit | Read recall | nDCG@10 | Not judged, among those read |
|---|---|---|---|---:|
| 24,000 characters | **+0.070 [0.035, 0.111]** | **+0.157 [0.135, 0.180]** | 0 | 0 of 1,465 |
| Always 8 passages, 12,000 characters | 0 | 0 | 0 | 0 of 802 |
| Always 8 passages, 24,000 characters | **+0.076 [0.041, 0.117]** | **+0.167 [0.146, 0.190]** | 0 | 0 of 1,509 |
| Weight 0.7 | -0.029 [-0.076, 0.012] | -0.001 [-0.031, 0.026] | **+0.024 [0.001, 0.046]** | 0 of 806 |
| Weight 1 (vectors) | -0.018 [-0.070, 0.035] | +0.003 [-0.029, 0.034] | +0.027 [-0.002, 0.056] | 0 of 813 |
| Weight 0 (BM25) | **-0.158 [-0.234, -0.082]** | **-0.104 [-0.140, -0.067]** | **-0.131 [-0.163, -0.098]** | 0 of 773 |
| 30 candidates of each search | -0.047 [-0.105, 0.012] | -0.024 [-0.060, 0.008] | -0.014 [-0.030, 0.003] | 38 of 784 |
| The user's words as the query | **-0.146 [-0.216, -0.076]** | **-0.125 [-0.162, -0.090]** | **-0.170 [-0.200, -0.140]** | 282 of 751 |
| Perfect order of today's candidates | **+0.146 [0.094, 0.199]** | **+0.191 [0.159, 0.227]** | **+0.395 [0.366, 0.425]** | 0 of 796 |
| Perfect order of 25 candidates of each search | **+0.158 [0.105, 0.216]** | **+0.209 [0.175, 0.246]** | **+0.463 [0.431, 0.495]** | 14 of 790 |

- With weight 0 or 1 the app's ranking still puts the passages of the other search at the end when places are left, and the runner does the same.
- **BM25 helps in one place only:** with vectors alone an answer is among the first 10 less often (hit@10 -0.076 [-0.123, -0.035]). For what is read, no difference is shown.
- More than a third of what the user's own words find was never judged and counts as wrong, so that loss is smaller than it looks.
- The two "perfect" rows sort by the labels themselves. No reranker can beat them on these labels; they are a ceiling, not a forecast.
- Several settings were tried at once, so none is chosen here. More text read can only raise read hit and read recall: whether the answers get better has to be tested on answers.

## Goal and order of the experiments

**Goal:** a better search and better answers for what they cost. Every experiment reports both sides:

- **Result:** recall@10, nDCG@10, read hit and read recall, with intervals; answer quality for the final combination.
- **Cost:** time for one question, requests or money, text sent to the model, memory, index size.

| # | Experiment | Expected for the result, from the errors | Expected cost | New embeddings |
|---|---|---|---|---|
| 0 | **Larger collection** (under way) | 79 of 97 misses have no answer in the collection. New passages can also push old ones down, which `--sizes` shows | Index and memory grow with the passages; longer start | The new works |
| 1 | **Character limit and number of passages** | Read recall +0.157 and read hit +0.070 at 24,000 characters. Always giving 8 passages changes nothing at 12,000, because they do not fit | About twice the text for each answer; maybe a later first word. No request, no memory | No |
| 2 | **Fusion weight, and words of BM25** | Vectors alone do about as well as both, BM25 alone far worse. BM25 tells "Creatine" from "creatine,". On [NFCorpus](#a-second-test-nfcorpus) that costs it 0.09 of nDCG@10 | None | No |
| 3 | **Embedding model**: `gemini-embedding-2` against today's `gemini-embedding-001`, on today's 233 works | Unknown. It comes before chunking, so that later embeddings are made once, with the better model | 4,064 embeddings, about 5 days of the free quota. Nothing at run time with the same dimensions | **All** |
| 4 | **Chunking**: search small parts and give the model the part around them; cut at headings; add the title or a context to what is searched | Passages have 2,710 characters on average, so about 4 fit. Smaller ones would hold more evidence in the same text, an alternative to step 1 | Index and memory grow with the number of parts; a context needs a model call for each passage, once | **All** |
| 5 | **Reranker** | At most +0.146 in read hit with today's candidates, +0.158 with 25 of each. 30 candidates without one gain nothing | Time in every search, and memory for a model or one request for each search | No |
| 6 | **Query wording** | Little: 3 answers are lost by the planner's query and 4 are not found by either search. The user's words alone are far worse | A longer prompt, or one more request | Queries only |
| 7 | **The best combination** | Single gains do not simply add up, so it is measured as a whole | All of the above together | No |

A change that gains nothing clear is left out when it costs something. Of two that gain the same, the cheaper one is taken.

**At the end** the combination is scored once on the test part, against the shipped search. Then it is checked on real coach answers: the same development questions answered by the coach with both settings, compared without knowing which is which, for whether the question is answered, whether the works support it, and whether it is safe. This works as in [the test of the research](./coach-research-eval.md), which needed 2 requests for an answer: about 160 for 40 questions.

For step 3, from [Google's page](https://ai.google.dev/gemini-api/docs/embeddings): the newer model is stable, reads up to 8,192 tokens and gives 128 to 3,072 dimensions. It has no `task_type`. The task is written into the text: `task: search result | query: ...` for a query and `title: ... | text: ...` for a passage. The vectors of the two models cannot be mixed, so all passages and all queries have to be made again. Compare both at 768 dimensions with the same passages, questions and settings, and judge what is new in the first places before comparing. The longer window is no gain for today's passages, which are all below 2,000 tokens; it matters only for larger ones. No request has been made for this yet.

For step 5, in this order: a small cross-encoder that runs in the Vercel function without a GPU (check the size of the model, the start time, and that it can read a whole passage), the fine-tuned reranker from `rag/` measured offline through `--rankings`, and an LLM reranker, which costs one request for each search from the shared daily quota.

New embeddings are the scarce part: the free tier allows 1,000 a day by [our notes](../rag/eval/README.md); [Google's page](https://ai.google.dev/gemini-api/docs/rate-limits) names no number for it. Embedding today's 4,064 passages again takes 5 days, and 50,000 would take 50. Try chunking with a local embedding model first, comparing old and new cuts under the same model, and use Gemini only for the winner.

Repeat steps 1 and 2 when the collection has grown: both depend on how crowded the first places are.

## A second test: NFCorpus

Our questions and labels come from one judge. [NFCorpus](https://www.cl.uni-heidelberg.de/statnlpgroup/nfcorpus/) (Boteva et al. 2016) is public and independent of us: 3,633 medical abstracts and, in the version of [BEIR](https://arxiv.org/abs/2104.08663), 323 test and 324 development queries. They are titles and topics of the website NutritionFacts.org, in plain words, such as "Citrus to Reduce Muscle Fatigue".

| Used for | Not used for |
|---|---|
| Size of the vector model, dimensions, BM25 weight and words, reranker | Chunking and the character limit: its texts are short abstracts (median 237 words) |
| | The planner and the answers: its queries are no questions to a coach |
| | Training and fitness: only 2 of the 323 test queries name muscles or exercise. **They stay with our own test** |

- **Its labels come from links, not from readers.** An abstract counts as relevant when an article of the website cites it (grade 2), or is tied to it over another article or a topic page (grade 1); 95% are grade 1. So some relevant passages count as wrong, and some loosely related ones as right. It can rank settings; its scores do not say how good a search is.
- **One website** chose the topics and the studies, with a view of its own (plant-based food). A result that holds only here does not decide for our collection. When the two tests disagree, ours counts.
- **Settings are chosen on its development part** and reported on its test part.
- **Terms:** free for academic use, else ask the author. The data stays outside the repository and out of the app. Only the loader and our scores are here.
- **Measures:** nDCG@10 and recall@10 as published work reports them (`trec_eval`: the grade is the gain). These are not the nDCG and recall of our own test. Recall@10 is low for every search, because half of the test queries have more than 16 relevant abstracts, and one has 475.

### Checked against published scores

BM25 alone on the test part, by our runner:

| Words | nDCG@10, ours | Published | Recall@100, ours | Published |
|---|---:|---:|---:|---:|
| Stemmed, without stop words, k1 1.5, b 0.75 (the app's) | 0.321 | 0.321, [same setup](https://arxiv.org/abs/2407.03618) | 0.248 | |
| Stemmed, without stop words, k1 0.9, b 0.4 | 0.319 | 0.322, [Anserini, one field](https://github.com/castorini/anserini/blob/master/docs/reproduce/from-document-collection/beir-v1.0.0-nfcorpus.flat.md) | 0.246 | 0.246 |
| Lower case, no punctuation (`--words plain`) | 0.304 | 0.306, [same setup](https://arxiv.org/abs/2407.03618) | 0.234 | |
| **As the app does it** | **0.214** | | **0.156** | |

The paper of BEIR has 0.325, with title and text as two fields, which our runner does not have. The two rows with a stemmer were a check made once, outside the repository. So the runner agrees with published work within 0.003.

**First finding:** the app's BM25 compares words exactly as they are written. Lower case and no punctuation alone give +0.090 nDCG@10 [0.070, 0.111] on the test part, and 0.207 against 0.265 on the development part. This is BM25 alone; how much is left of it beside the vectors is experiment 2.

### What it can tell apart

With 323 queries, differences in nDCG@10 of about 0.02 to 0.03 are found 4 times in 5. That is finer than our own test.

Published scores of the models planned here, from the [results of MTEB](https://github.com/embeddings-benchmark/results), to check our vectors against:

| Model | nDCG@10 | Recall@10 |
|---|---:|---:|
| Qwen3-Embedding-4B | 0.411 | 0.202 |
| BGE large / base / small, en-v1.5 | 0.381 / 0.374 / 0.343 | 0.192 / 0.178 / 0.162 |
| Qwen3-Embedding-0.6B | 0.367 | 0.179 |
| BGE-M3 | 0.314 | 0.147 |

So the published gap between Qwen's 4B and 0.6B is 0.044 here, large enough to be seen. Ours can differ a little, because our instruction before the query is another one. The older BGE models can be compared here in full: most abstracts fit into their 512 tokens. No score of `gemini-embedding-001` was found. Measuring it would take about 4,280 embeddings, 5 days of the free quota, and is not planned.

### Running it

```sh
cd web    # <data>: nfcorpus.zip from the BEIR page, unpacked outside the repository
npx tsx lib/ai/eval/retrieval/nfcorpus.ts run     --data <data> --words plain
npx tsx lib/ai/eval/retrieval/nfcorpus.ts prepare --data <data> --out <folder>
# then rag/scripts/embed_experiment.py run --out <folder> --model <model>
npx tsx lib/ai/eval/retrieval/nfcorpus.ts run     --data <data> --index <folder>/<model>/dim-512 --weight 0.7
```

The zip is linked in [BEIR's list](https://github.com/beir-cellar/beir#beers-available-datasets) (MD5 `a89dba18a62ef92f7d323ec890a0d38d`). On a T4 the 0.6B needs 3 minutes for it and the 4B 12. The results are [below](#first-results-on-nfcorpus).

### Is there a public set for exercise?

None that fits was found in a short search (the collections of [ir_datasets](https://ir-datasets.com/), the health tracks of TREC and CLEF, Hugging Face, and papers on sports).

- The health collections of TREC and CLEF are about patients, diseases and false claims. Single topics touch exercise, such as "exercise scoliosis" in 2019.
- The closest is a benchmark for [sports rehabilitation](https://arxiv.org/abs/2601.00216) with 1,637 questions and marked evidence. It is about treating injuries, its questions were written and its evidence graded by language models, and it is offered under an anonymous link.
- `fitness-qa` on Hugging Face has questions with answers, but nothing says which text of a collection is relevant.

So training and fitness are measured only by our own test.

## A local model for the experiments

Embedding all of a large collection again and again is not possible with Gemini's free tier. So chunkings, sizes and rerankers are compared under one open model on a graphics card. **Its results are not Gemini's.** It can say which of two settings is better under one model; the winner still has to be embedded with Gemini and measured before the app changes.

The model has to read a whole passage: in the trials the median was about 590 tokens and the longest of 400 had 1,427. It also needs a licence that allows this use and has to fit into 8 GB.

| Model | Licence | Window | Dimensions | Published retrieval result (nDCG@10) |
|---|---|---:|---:|---|
| [**Qwen3-Embedding-0.6B**](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B), chosen | Apache 2.0 | 32,000 | 1,024, may be cut to 32 | 61.8, [MTEB English v2](https://arxiv.org/abs/2506.05176) |
| [BGE-M3](https://huggingface.co/BAAI/bge-m3), the comparison | MIT | 8,192 | 1,024 | 48.8, BEIR, from [Snowflake's table](https://huggingface.co/Snowflake/snowflake-arctic-embed-l-v2.0) |
| [gte-modernbert-base](https://huggingface.co/Alibaba-NLP/gte-modernbert-base) | Apache 2.0 | 8,192 | 768 | 55.3, BEIR |

The two benchmarks hold different sets, so 61.8 and 55.3 cannot be compared directly. `multilingual-e5-large-instruct` is in both: Qwen's model is 8.4 points above it, gte-modernbert 2.9. In Qwen's table an experimental Gemini embedding model of March 2025 has 64.4. That is near, but it is not the model that the app uses.

Qwen's model wants an instruction before a query and none before a passage. BGE-M3 wants none. Its vectors are not cut to smaller sizes, because its card does not say that it was trained for that. The older BGE models (`small`, `base` and `large` `en-v1.5`) read only 512 tokens, so they would see less than all of most of today's passages. They fit only an experiment with smaller chunks.

### Before trusting it

1. Embed today's 4,064 passages with it and compare with Gemini's stored vectors on the development searches: how many of the first 5, 10 and 20 passages are the same (`agree`).
2. Run the labelled questions with both. The local model is good enough if the settings that are clearly better or worse with Gemini (24,000 characters, 30 candidates, BM25 alone) go the same way.
3. If they do not, try BGE-M3 before using either for a decision.

A small trial with 200 passages of today's works is no such check: with so few to choose from, 53% of the first 10 were the same.

### Running it here

[`embed_experiment.py`](../rag/scripts/embed_experiment.py) needs no key and writes only to a folder outside git. It saves after every 256 passages (about 20 seconds of work). `run` embeds one folder after the other, with the queries, and writes an index for each size of the vectors. The same command goes on where it stopped: after Ctrl+C, a closed window, a crash or `--minutes 10`. `--pause 5` lets the computer rest between the parts.

```sh
cd rag    # with the Python of .venv
python scripts/embed_experiment.py cut     --out <folder> --texts <texts> --manifest <manifest.csv>
python scripts/embed_experiment.py run     --out <nfcorpus folder> <folder> --model <path>/Qwen3-Embedding-0.6B --dims 1024 512 256
```

The first folder is what `nfcorpus.ts prepare` wrote. Each vector is made once, at full size, then cut and scaled again for the smaller sizes. The files hold 16-bit integers scaled to their largest value, as in the shipped index, not vectors of length 1: the runner divides by the length, and anything else that reads them has to do so too. When searches are added later, `cut` and the same `run` embed only those. `run.ts --index <folder>/<model>/dim-512 --embed <folder>/<model>/dim-512/query-vectors.json` scores one.

**The collection:** the 2,730 works of [`manifest.csv`](../rag/data/experiment/manifest.csv) give 35,135 passages: 4,064 for the 233 works of today, 7,458 for 500, 13,608 for 1,000. Today's passages stay word for word what they are, so that their judgements hold. Cut anew with the same splitter (`--fresh`) it would be 35,204.

Trial of the 0.6B on an RTX 5060 Laptop (8 GB) with 200 passages of the whole collection, 8 at a time: 14.6 passages a second, 1.8 GB of graphics memory, 85 ms for one query, no passage longer than 1,427 tokens. That is about 40 minutes for the whole collection. A long run on a warm laptop may be slower.

### The 4B in Google Colab

[`embed_4b.ipynb`](../rag/notebooks/embed_4b.ipynb) needs a T4 (16 GB) and no key. The notebook itself was not run: the runs so far used the same script and settings from the command line. It stays as the way without the CLI.

1. Here, after `cut`: `python scripts/embed_experiment.py pack --out <folder> --zip fitcore-embed.zip`. The zip (about 27 MB) holds the passages, the queries and the script. Make it after the last searches are stored, or their vectors are missing. The texts are not in git, so this is how they get there.
2. The owner uploads the zip to the top of their Google Drive, [opens the notebook in Colab](https://colab.research.google.com/github/G1lollipop/fitcore/blob/rag-improvement/rag/notebooks/embed_4b.ipynb), chooses **Runtime > Run all** and allows access to Drive.
3. Parts are saved to Drive, so after a lost connection "Run all" goes on.
4. The browser downloads `fitcore-embed-4b.zip`. Here: `unpack --out <folder> --zip fitcore-embed-4b.zip`, then `join --model Qwen3-Embedding-4B --dims 2560 1024 512 256`.

## The size of the embedding model

How much does a larger embedding model give here, and what does it cost? Two open models of one family answer that. Only size and dimensions are compared; no embedding model is fine-tuned.

**[Qwen3-Embedding-4B](https://huggingface.co/Qwen/Qwen3-Embedding-4B) is measured once, with the basic setup, as a fixed reference line.** No improvement is repeated on it. The question at the end is how **the improved small system compares with the plain 4B**. A better score then does not mean that the small model has become as good as the large one, because the same improvements might help the 4B too.

| | |
|---|---|
| Models | Qwen3-Embedding-0.6B at 1,024 dimensions (its full size), 512 and 256; Qwen3-Embedding-4B at 2,560 (full), 1,024, 512 and 256 |
| Same for both | Passages, questions, planner queries, and the instruction of the model card |
| Basic setup | Vectors only (weight 1, 10 candidates), 3, 5 or 8 passages, 12,000 characters |
| Reference | `gemini-embedding-001` at 768 dimensions, on today's 233 works only |
| Result | Recall@10, nDCG@10, read recall, each with the paired 95% interval |
| Cost | Time for one query, graphics memory, index size |

- Measured on our own questions and on [NFCorpus](#a-second-test-nfcorpus).
- Known before: 0.6B has 1.2 GB of weights and the 4B 8 GB. 1,000 passages take 5.1 MB at 2,560 dimensions, 2.0 at 1,024, 1.0 at 512 and 0.5 at 256. On MTEB English v2 retrieval the 4B has 68.5 and the 0.6B 61.8 (nDCG@10).
- First the new passages among the first 10 of both models are judged. Otherwise the search whose passages were read before wins.
- If the interval of a difference holds zero, the result is **"no gap shown"**. That is not "no gap".
- The time for one query is comparable only on the same card: the 0.6B is measured once more on Colab's T4.

### First results, on NFCorpus

December 26, 2026, on a free T4 in Colab. Test part, vectors alone, 323 queries. The difference is to the 0.6B at 1,024 dimensions, with its 95% interval.

| Model and dimensions | nDCG@10 | Difference | Recall@10 | 1,000 passages |
|---|---:|---|---:|---:|
| **4B, 2,560** | **0.414** | +0.047 [0.033, 0.063] | 0.204 | 5.1 MB |
| 4B, 1,024 | 0.404 | +0.037 [0.022, 0.052] | 0.195 | 2.0 MB |
| 4B, 512 | 0.389 | +0.022 [0.007, 0.037] | 0.187 | 1.0 MB |
| 4B, 256 | 0.370 | +0.003 [-0.012, 0.019] | 0.180 | 0.5 MB |
| **0.6B, 1,024** | **0.367** | | 0.181 | 2.0 MB |
| 0.6B, 512 | 0.353 | -0.014 [-0.021, -0.008] | 0.176 | 1.0 MB |
| 0.6B, 256 | 0.343 | -0.024 [-0.034, -0.013] | 0.168 | 0.5 MB |

Both models are within 0.003 of their published scores (0.411 and 0.367), so the embedding is right.

| Cost on the T4 | 0.6B | 4B |
|---|---:|---:|
| One query, median / 95% | 46 / 59 ms | 57 / 91 ms |
| Graphics memory of the model alone | 1.1 GB | 7.7 GB |
| Passages of our collection a second | 13 | 3.1 |

- The larger model is better, by 0.047. Cut to 256 dimensions it loses all of that.
- For the 0.6B, half the dimensions cost 0.014. That is a small loss for half the index.

**With BM25 beside the vectors** (0.6B, 1,024 dimensions, 100 candidates of each search), nDCG@10:

| Share of the vectors | BM25 as the app does it | Without case and punctuation |
|---|---|---|
| 0.5 (the app) | 0.297, -0.070 [-0.089, -0.051] | 0.345, -0.022 [-0.037, -0.008] |
| 0.7 | 0.321, -0.046 [-0.062, -0.031] | 0.345, -0.022 [-0.035, -0.010] |
| 1, vectors alone | 0.367 | 0.367 |

Every mix is worse than the vectors alone here, and the exact words of the app cost the most. The development part says the same. This is one test, about nutrition and with another model than the app's, so it is a reason to look at the weight and the words first, not yet a reason to change them.

### On our own questions

Vectors alone (weight 1), today's 233 works, the 171 development questions with evidence.

| Model and dimensions | Recall@10 | nDCG@5 | nDCG@10 | Hit@10 | MRR | Read hit | Read recall | Not judged, first 10 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Gemini, 768** | 0.568 | 0.520 | 0.483 | 0.825 | 0.646 | 0.778 | 0.335 | 0% |
| **4B, 2,560** | 0.581 | 0.532 | 0.497 | 0.895 | 0.693 | 0.819 | 0.317 | 0% |
| 4B, 1,024 | 0.546 | 0.517 | 0.476 | 0.865 | 0.676 | 0.795 | 0.316 | 10% |
| 4B, 512 | 0.504 | 0.489 | 0.441 | 0.860 | 0.672 | 0.760 | 0.290 | 19% |
| 4B, 256 | 0.455 | 0.442 | 0.393 | 0.836 | 0.630 | 0.743 | 0.268 | 29% |
| **0.6B, 1,024** | 0.459 | 0.419 | 0.388 | 0.795 | 0.576 | 0.743 | 0.263 | 0% |
| 0.6B, 512 | 0.433 | 0.397 | 0.363 | 0.795 | 0.548 | 0.708 | 0.258 | 16% |
| 0.6B, 256 | 0.394 | 0.361 | 0.327 | 0.766 | 0.511 | 0.661 | 0.225 | 28% |

Only the three rows in bold were judged in full. The cut vectors lose something to passages that nobody has read, so **the loss from fewer dimensions is probably smaller than it looks here**.

| Difference | nDCG@10 | Recall@10 | Read hit | Read recall |
|---|---|---|---|---|
| 0.6B against Gemini | **-0.095 [-0.132, -0.058]** | **-0.110 [-0.155, -0.065]** | -0.035 [-0.099, 0.029] | **-0.071 [-0.110, -0.036]** |
| 4B (2,560) against Gemini | +0.014 [-0.023, 0.050] | +0.013 [-0.032, 0.057] | +0.041 [-0.023, 0.111] | -0.017 [-0.055, 0.019] |
| 4B (2,560) against 0.6B (1,024) | **+0.109 [0.082, 0.137]** | **+0.122 [0.087, 0.160]** | **+0.076 [0.029, 0.129]** | **+0.054 [0.028, 0.083]** |
| 4B against 0.6B, both 1,024 | **+0.088 [0.059, 0.118]** | **+0.087 [0.054, 0.123]** | **+0.053 [0.006, 0.105]** | **+0.053 [0.024, 0.085]** |

- **The 0.6B is behind Gemini and behind the 4B.** Only its hits against Gemini are undecided.
- **Between the 4B and Gemini no gap is shown** in nDCG, recall or what is read. The 4B has an answer among the first 10 more often (hit@10 +0.070 [0.018, 0.129]), one of nine measures looked at.
- The order of the 4B and the 0.6B is the same as on NFCorpus, and the gap is larger here.

### What our questions can tell apart

The smallest true difference that is found 4 times in 5, from the spread in the runs above (171 questions).

| Compared | nDCG@10 | Recall@10 | Read recall | Read hit |
|---|---:|---:|---:|---:|
| Two models | 0.04 to 0.05 | 0.05 to 0.07 | 0.04 to 0.05 | 0.07 to 0.09 |
| Dimensions of one model | 0.02 | 0.03 | 0.03 | 0.05 |
| Weights | 0.03 to 0.05 | 0.05 to 0.06 | 0.04 to 0.05 | 0.06 to 0.11 |
| 24,000 characters | | | 0.03 | 0.06 |

- **The improved small system against the plain 4B:** differences of about 5 points in nDCG@10 or read recall.
- Smaller steps stay undecided, and then the cheaper setting is kept.
- The test part will have about 114 questions with evidence, so differences there have to be about 1.2 times as large.

### What is still to be judged

New pairs of a question and a passage for the larger collection, for the 196 development questions and the first 10 of each search. Counted for the searches that have vectors: BM25 in both ways, the 0.6B, and the 4B where it is complete.

| Works | Passages | New pairs | New passages | With Gemini and the app's search too, and the 4B |
|---|---:|---:|---:|---:|
| 1,000 | 13,608 | 2,857 | 2,062 | about 3,400 |
| 2,730 (all) | 35,135 | 3,378, without the 4B | 2,817 | about 4,600 |

The last column is an estimate: Gemini has no vectors for the new works, so it takes the overlap of the searches on today's works. The two sizes share some pairs, so both together are fewer than the sum. For comparison: the 5,130 pairs of this round took 30 runs of Sonnet, about 4 million tokens.

### Where it runs

All runs are made in Google Colab on the free T4, started from the command line with [Google's Colab CLI](https://github.com/googlecolab/google-colab-cli), because the graphics card of the owner's computer is in use. The script is the same. The collection is final (`2652e1a`). With the 0.6B all 35,135 passages took 44 minutes. The 4B needs about 3.2 hours; 30,720 passages are done, among them all of the 1,000-work size. The last 4,415 are missing: the Colab session was lost twice, and on December 27 no free T4 was to be had. The 44 newest searches, all of the test part, have no vectors of either open model yet. Nothing that is measured next needs these; the same `run` makes only what is missing.

## What the test can tell apart

The smallest true difference that is found 4 times in 5 (paired, two-sided 5%), by how many questions change between two settings. It is worked out as 2.8 x standard deviation / square root of the number of questions.

| Questions with evidence | 10% change | 20% change |
|---|---:|---:|
| 40 | 0.140 | 0.198 |
| 80 | 0.099 | 0.140 |
| 150 | 0.072 | 0.102 |
| 170 (the development part) | 0.068 | 0.096 |
| 300 | 0.051 | 0.072 |

In the runs above 0 to 27% changed in read hit. **Even 327 questions are too few for small steps:** a gain of 5 points in read hit needs about 310 questions with evidence when 10% change, and about 630 when 20% change. Read recall and nDCG@10 are finer ([above](#what-our-questions-can-tell-apart)).

Use read recall and nDCG@10 to choose, and read hit as the check that nothing broke. The questions now are 327 in scope, 196 for development and 131 for the test. With evidence for 171 of the 196, that finds about 7 to 10 points in read hit on the development part. Smaller gains than that should be reported as undecided.

## Limits of this test

- Claude wrote the questions and the labels. Nobody with training in the field checked them, and no real user's question is in it.
- The labels fit the searches that were pooled. A search that finds other passages looks worse than it is; compare the "not judged" column before believing a loss.
- The quotes come from today's passages, so evidence that is split between two passages could hardly be labelled. "Split: 0" is therefore no finding. New chunkings have to be pooled and judged before they are compared.
- Recall is out of the evidence that the pool found, not of all there is.
- The searches were recorded once. The planner can write another query on another day, and with a filled profile.
- The collection may hold several works that say the same. Each quote counts, so read recall rewards reading the same finding twice.

## Requests used

359 requests to the planner's model and 686 embeddings, all in the free tier, on December 26 and 27. The queries' vectors are stored; the runner uses none. After a change of questions, [`ask.ts`](../web/lib/ai/eval/retrieval/ask.ts) asks only for what is missing and can be stopped and started again.

## Practice this follows

The abstracts and summaries of the papers were read, not every paper in full.

- Pooling several searches, and its limits: [Zobel 1998](https://www.cs.cornell.edu/courses/cs574/2002fa/assignments.org/zobel-sigir98.pdf); pools are biased in large collections: [Buckley et al. 2007](https://link.springer.com/article/10.1007/s10791-007-9032-x).
- Reporting the share that was not judged: [Lin et al. 2020](https://arxiv.org/pdf/2010.06467).
- Evidence as exact text, so that chunkings can be compared: [Chroma, evaluating chunking](https://research.trychroma.com/evaluating-chunking).
- Paired comparison and resampling: [Smucker et al. 2007](https://ciir-publications.cs.umass.edu/getpdf.php?id=744).
- The second test: Vera Boteva, Demian Gholipour, Artem Sokolov and Stefan Riezler, "A Full-Text Learning to Rank Dataset for Medical Information Retrieval", ECIR 2016, [PDF](http://www.cl.uni-heidelberg.de/~riezler/publications/papers/ECIR2016.pdf); given out by BEIR: [Thakur et al. 2021](https://arxiv.org/abs/2104.08663).
