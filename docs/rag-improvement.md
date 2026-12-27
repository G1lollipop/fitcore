# Improving the coach's search: the test and the plan

Written December 26, 2026. This file describes how the search is measured, what it does today, and in which order to try changes. Nothing here changed how the app searches. How the search works is in [research-index.md](./research-index.md).

**State:** the questions, the split and the runner are finished, and every question has its searches and their vectors. The labels are not final: 45 of the 196 development questions in scope are labelled, and no test question is. The rest is labelled with the passages of the larger collection, once it is embedded. Treat the numbers below as a first look, not as the baseline to beat.

## The test

| Part | Content |
|---|---|
| Questions | 357 in English, written for this test in the words of users: 327 in scope, 30 out of scope. The 177 newest cover the 83 topics of the collection; the 150 older ones have 19 coarser topic names, so the files hold 95 names in all |
| Split | Development 196 + 18, test 131 + 12, fixed by a hash inside each topic |
| Searches | What the coach's planner really sent for each question, asked once with the app's prompt and `gemini-3.5-flash-lite`, for a user with an empty profile |
| Evidence | Exact sentences and the file of the work, with a grade: 2 answers the question by itself, 1 only helps |
| Files | [`web/lib/ai/eval/retrieval/`](../web/lib/ai/eval/retrieval/) |

The app does not search with the user's question. The planner writes a query, so the queries are stored and used by default (`--query user` takes the question itself). In the development part it wrote none for 7 questions in scope, 3 of them labelled. Those are searched as typed and are part of all scores; only the table of causes names them apart. It searched for 4 of the 18 questions out of scope.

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

It reports hit and recall at 1, 3, 5, 8 and 10, MRR and nDCG@10. For **what the model reads** under the character limit it reports the same two: `read hit` (is an answer among it) and `read recall` (how much of all known evidence).

- **Hit** asks for an answer (grade 2) when the question has one, else for any evidence. **MRR** uses the whole list that the search returns.
- **Recall** is the evidence found out of all known evidence. It cannot reach 1 in the first places when a question has many pieces.
- **nDCG@10** counts pieces of evidence, not passages. Each is discounted by the passages above it that hold nothing new of its grade or better, and the ten that count most are taken. So a perfect order scores 1, and the best possible is the same however the text is cut. This is our own variant: do not compare it with published nDCG values.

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
| nDCG@10 | 0.592 |
| **Read hit** | **0.875** |
| **Read recall** | **0.492** |
| Passages read, mean | 4.1 (10,995 characters) |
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

## Goal and order of the experiments

**Goal:** a better search and better answers for what they cost. Every experiment reports both sides:

- **Result:** recall@10, nDCG@10, read hit and read recall, with intervals; answer quality for the final combination.
- **Cost:** time for one question, requests or money, text sent to the model, memory, index size.

| # | Experiment | Expected for the result, from the errors | Expected cost | New embeddings |
|---|---|---|---|---|
| 0 | **Larger collection** (under way) | 11 of 15 misses have no answer in the collection. New passages can also push old ones down, which `--sizes` shows | Index and memory grow with the passages; longer start | The new works |
| 1 | **Character limit and number of passages** | Read recall +0.26 at 24,000 characters. Always giving 8 passages changes nothing at 12,000, because they do not fit | About twice the text for each answer; maybe a later first word. No request, no memory | No |
| 2 | **Fusion weight, and words of BM25** | Vectors alone do about as well as both, BM25 alone far worse. BM25 tells "Creatine" from "creatine,". On [NFCorpus](#a-second-test-nfcorpus) that costs it 0.09 of nDCG@10 | None | No |
| 3 | **Embedding model**: `gemini-embedding-2` against today's `gemini-embedding-001`, on today's 233 works | Unknown. It comes before chunking, so that later embeddings are made once, with the better model | 4,064 embeddings, about 5 days of the free quota. Nothing at run time with the same dimensions | **All** |
| 4 | **Chunking**: search small parts and give the model the part around them; cut at headings; add the title or a context to what is searched | Passages have 2,710 characters on average, so about 4 fit. Smaller ones would hold more evidence in the same text, an alternative to step 1 | Index and memory grow with the number of parts; a context needs a model call for each passage, once | **All** |
| 5 | **Reranker** | At most +0.100 in read hit with today's candidates, +0.125 with 25 of each. 30 candidates without one make it worse | Time in every search, and memory for a model or one request for each search | No |
| 6 | **Query wording** | Only 1 answer is not found by either search, and the planner already rewrites. First look at the questions it does not search for | A longer prompt, or one more request | Queries only |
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

Both models agree with their published scores (0.411 and 0.367), so the embedding is right.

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

**On our own questions nothing can be said yet.** On today's 233 works, Gemini shares 43% of its first 10 passages with the 4B and 38% with the 0.6B. With vectors alone, 62 of the 192 passages that the 4B gives to the model were never judged, 77 of 208 for the 0.6B, and 21 of 190 for Gemini. They count as wrong until they are read, which favours Gemini. So the new passages are judged first.

### What our questions can tell apart

Differences that would be found 4 times in 5, from the spread in the runs above. For recall@10 and nDCG@10 between two models it is not measured yet; work it out again after the first run.

| Part | Questions with evidence | Read recall | Read hit (10% / 20% change) |
|---|---:|---:|---:|
| Development, labelled now | 40 | 0.051 to 0.102 | 0.140 / 0.198 |
| Development, all | about 170 | 0.025 to 0.050 | 0.068 / 0.096 |
| Test, all | about 114 | 0.030 to 0.060 | 0.083 / 0.117 |

- **0.6B against 4B, and the improved small system against the plain 4B:** a difference of about 5 points or more, once all development questions are labelled. With today's labels only one of about 10.
- **Dimensions:** 256 against full size perhaps; 1,024 against 512 probably not.
- **Character limit:** yes, its effect on read recall is far larger than these limits.
- **Weight, reranker and query wording:** only if they give 3 to 5 points. Smaller steps stay undecided, and then the cheaper setting is kept.
- **The combination on the test part:** a gain of about 6 points in read recall or more.

### Where it runs

All runs are made in Google Colab on the free T4, started from the command line with [Google's Colab CLI](https://github.com/googlecolab/google-colab-cli), because the graphics card of the owner's computer is in use. The script is the same. The collection is final (`2652e1a`). With the 0.6B all 35,135 passages took 44 minutes. The 4B needs about 3.2 hours; 30,720 passages are done, among them all of the 1,000-work size. The last 4,415 are missing: the Colab session was lost twice, and on December 27 no free T4 was to be had. The 44 newest searches, all of the test part, have no vectors of either open model yet. Nothing that is measured next needs these; the same `run` makes only what is missing.

## What the test can tell apart

The smallest true difference that is found 4 times in 5 (paired, two-sided 5%), by how many questions change between two settings. It is worked out as 2.8 x standard deviation / square root of the number of questions.

| Questions with evidence | 10% change | 20% change |
|---|---:|---:|
| 40 (now) | 0.140 | 0.198 |
| 80 | 0.099 | 0.140 |
| 150 | 0.072 | 0.102 |
| 170 (about all of the development part, when labelled) | 0.068 | 0.096 |
| 300 | 0.051 | 0.072 |

In the runs above 0 to 33% changed in read hit. **Even 327 questions are too few for small steps:** a gain of 5 points in read hit needs about 310 questions with evidence when 10% change, and about 630 when 20% change. Read recall is finer: 0.051 to 0.102 could be found with 40 questions, which becomes about 0.04 to 0.07 with 80.

Use read recall and nDCG@10 to choose, and read hit as the check that nothing broke. The questions now are 327 in scope, 196 for development and 131 for the test. With evidence for about 170 of the 196, that finds about 7 to 10 points in read hit on the development part. Smaller gains than that should be reported as undecided.

## Limits of this test

- One judge wrote the questions and the labels. Nobody with training in the field checked them, and no real user's question is in it.
- 45 of 196 development questions in scope are labelled. The pool is shallow for the other searches (2 passages each), which favours the shipped one; compare the "not judged" column before believing a loss.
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
