# Improving the coach's search: the full record

**In a hurry? [The results on one page](./rag-results.md).** This is the full record.

Written December 26, 2026. **The experiments are finished, and no more are planned** (December 28, 2026). This file describes how the search was measured, what was tried, and in which order. Plans and open points below are those of the day they were written. Until round 3 nothing here changed the app; since then the coach [gets more text](#round-3-real-answers-with-twice-the-text). How the search works is in [research-index.md](./research-index.md).

**State:** all 196 development questions in scope are labelled on today's 233 works, the [baseline](#baseline-the-shipped-search) is measured, the [settings](#round-1-settings-and-what-a-larger-collection-adds) have been tried, and [rerankers and smaller cuts](#round-2-reranking-and-chunking) are compared. With the longer text and smaller pieces [no gap to a seven times larger embedding model is shown](#small-against-large-the-answer) in what the coach reads, with all labels. That was before the larger model got the smaller pieces too: [then it leads again](./rag-experiments-2.md#base-and-target-1), by +0.047 [0.027, 0.067] in read recall. Smaller pieces won under the open 0.6B model. Whether they also help under Gemini's vectors stays open: embedding the collection again to find out is no longer planned, and the app keeps today's cut. [Real answers](#round-3-real-answers-with-twice-the-text) are a little better with twice the text, so the app now gives the coach up to 24,000 characters and 12 passages. [Two stricter wordings](#the-two-trials) of when a sentence gets a source number did not lower the share of unsupported ones, and [quoting the passage](#the-trials-of-round-5) did not lower it enough. The test questions have [their first labels](#rules-for-the-test-part). The larger collection was used only to see which questions it could answer; it was never scored in a comparison of settings, because [its new passages were not all judged](#what-is-still-to-be-judged).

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
- **A third round** came with [round 1 of the experiments](#round-1-settings-and-what-a-larger-collection-adds): 2,244 pairs, read by Sonnet with the same rules. 232 were for new settings on today's works, the rest for the larger collection. Opus read 227 of them (10%) blind:

| Third round | Agreement | Kappa |
|---|---:|---:|
| Same grade (0, 1 or 2) | 90.3% | 0.80 |
| Evidence or none | 94.7% | 0.88 |
| Answer or not | 95.6% | 0.75 |

  Of the 22 differences Sonnet was higher in 18. Of its 25 answers in this sample Opus called 17 an answer and 8 only a help. So the number of answers is rather too high than too low.
- **A fourth round** came with [round 2](#round-2-reranking-and-chunking): the 194 pairs that a reranker put in front of the coach and nobody had read. Because the third round was too generous with answers, **the rules for a 2 were made stricter first**. The quoted sentences alone have to name the very thing that was asked (not only its class), state the answer itself, rest on more than one small study, and hold for the person who asks. The border between help and nothing stayed. Sonnet gave 0 to 163 pairs, 1 to 23 and 2 to 8. Opus read 24 of them (12%) blind: 21 the same grade, 3 one lower, none an answer for either. So few answers cannot show whether the new border holds. Older labels were not read again, so an answer found from now on has a harder test than one found before.
- **A fifth round** came with the smaller cuts and the larger rerankers of round 2: all 4,000 pairs that one of them put in front of the coach and nobody had read, with the rules of the fourth round. Sonnet gave 0 to 3,595, 1 to 362 and 2 to 43. Opus read 401 of them (10%) blind:

| Fifth round | Agreement | Kappa |
|---|---:|---:|
| Same grade (0, 1 or 2) | 97.5% | 0.84 |
| Evidence or none | 97.5% | 0.84 |
| Answer or not | 100% (4 answers) | 1.00 |

  All 10 differences are between help and nothing, and Sonnet was higher in 9. So this round holds a little too much weak help, and that favours the smaller cuts: at 24,000 characters today's cut reads none of this round's evidence, the 1,800 cut 98 pieces and the 1,000 cut 191. [How much of their gain rests on it](#b-chunking) is checked beside the result. Most of these passages hold nothing, which makes agreement easier than in the rounds before.
- **A sixth round** came with [the 0.6B against the 4B](#small-against-large-the-answer): 600 pairs that the vectors alone put in front of the coach at 24,000 characters, 552 of them from the 1,800 cut. Sonnet read them with the rules of the fourth round and gave 0 to 539, 1 to 56 and 2 to 5. **Nobody read a sample a second time.** It helps mostly one row: of its 61 new pieces of evidence the 1,800 cut reads 38 at 24,000 characters, the 4B 2. Without this round the 1,800 cut has +0.017 [-0.021, 0.055] in read recall against the 4B at 24,000, not +0.028: the same conclusion. The tables of rounds 1 and 2 were not worked out again.
- **A seventh round** came with [the second series](./rag-experiments-2.md#the-labels-of-this-round): 7,448 pairs, 395 with evidence. Today's works now hold 2,678 pieces of evidence, 674 of them answers. Two smaller rounds followed for [part D](./rag-experiments-2.md#d-joining-the-two-searches) (103 pairs) and [the combinations](./rag-experiments-2.md#how-g1-and-g2-are-decided) (607 pairs); now it is 2,765 pieces and 682 answers. The tables on this page were not worked out again.
- **The result on today's works up to the sixth round:** 2,273 pieces of evidence, 643 of them answers. 121 questions have an answer, 57 only help, 18 have nothing. With the works of the larger collection that were judged it is 3,035 pieces and 925 answers.
- `pool.ts agreement` puts all rounds together, but leaves out passages that are not in the index it reads. To count those of the larger collection too, add `--index <folder of the collection>`.
- **Known flaws, left as they are:** `r052` quotes "1–4 g/kg/day", which looks like a typo in the paper itself. Several quotes of one work can say the same thing, and each counts. The runner leaves out evidence from works that the index under test does not hold.

What nobody has read is not evidence of anything. The runner counts it as wrong in the scores, and always prints how much of it there is. When a new search shows much more of it than the old one, judge first and compare then.

### Judging again when the collection grows

`show` leaves out every passage that was read for the question before, also under a new cut, so only new candidates have to be read. It knows them by the text of the index they were read in: the shipped one and `--index` always count, name any other with `--judged <folder>`.

```sh
cd web
npx tsx lib/ai/eval/retrieval/pool.ts show --index <folder> --ids r001,r003 --out <sheet.txt>
npx tsx lib/ai/eval/retrieval/pool.ts take --index <folder> --sheet <sheet.txt> --answers <answers.txt>
```

`--rankings <file> --only` shows nothing but the passages named in the file. For a baseline, `show --first 10 --models <folder,...>` takes the first 10 of each search. The format of the answers is at the top of [`pool.ts`](../web/lib/ai/eval/retrieval/pool.ts). `take` only adds; an answer taken by mistake has to be removed from the file by hand.

### Rules for the test part

1. Choose settings on the development part only. The runner lists single misses only there.
2. Open the test part once for each final candidate, and write the date and result here. Do not change the candidate afterwards.
3. The files are frozen by their SHA-256 (with LF line ends); a unit test compares it with this page.

| File | SHA-256 |
|---|---|
| `questions.test.json` | `8c0fa8f6fc64108f72ab24f4333f6354a15c6ad4d3026aa63459abf9258ab1b4` |
| `judgements.test.json` | `d07286efc375e6a4425f90081a8dce10bafa081c3d4a1b80ebac69383ce2c745` |

Opened on December 28, 2026, for [G3 of the second series](./rag-experiments-2.md#how-g3-is-decided). Its [labels](./rag-experiments-2.md#the-labels-of-g3-before-its-first-score) were pushed at 19:58 (`4a266e73`), and it was scored once after that. **[Result](./rag-experiments-2.md#results-of-g3):** the gain of the tuned small system over the plain one is not confirmed, +0.030 [−0.006, +0.065] in read recall ("not worse"). Against the 4B "no gap shown", −0.022 [−0.069, +0.023]. The combination is not changed after this. The live app’s own search was not among the rows, so there is still no test baseline for it.

**The question file was changed once after it was frozen**, on December 26 and 27, 2026: 71 questions were added to its 60 in scope. That was fair only because no test question had a label and no search result of the test part had been looked at. All 177 new questions were written and split before any of them was searched, by the same draw ([`add.ts`](../web/lib/ai/eval/retrieval/add.ts)), and no older question moved. The hash changed a last time when the planner's searches for the last 45 were stored; no question changed. `add.ts` refuses to run once there are test labels.

## Running it

No key and no network are needed. One setting takes about 2 seconds, 4 with the comparison; with 52,832 made-up passages it took 33 seconds, and four nested sizes 46 seconds.

```sh
cd web
npx tsx lib/ai/eval/retrieval/run.ts --causes                 # the shipped search
npx tsx lib/ai/eval/retrieval/run.ts --limit 12000 --k adaptive  # the app until round 3, the baseline below
npx tsx lib/ai/eval/retrieval/run.ts --weight 0.7 --words plain
npx tsx lib/ai/eval/retrieval/settings.ts                     # all settings of round 1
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

December 27, 2026. Development part, 4,064 passages of 233 works, weight 0.5, 3, 5 or 8 passages, 12,000 characters. 172 of the 196 questions have evidence, and nothing among the first 10 or among what is read is unjudged. **This is the baseline to beat.** 95% intervals in brackets.

| Measure | At 5 | At 10 |
|---|---|---|
| Hit | 0.814 [0.756, 0.866] | 0.890 [0.837, 0.930] |
| Recall | 0.368 [0.332, 0.407] | 0.550 [0.512, 0.586] |
| nDCG | 0.481 [0.438, 0.522] | 0.444 [0.409, 0.477] |

| Measure | Value |
|---|---|
| MRR | 0.649 [0.589, 0.707] |
| **Read hit** | **0.785 [0.721, 0.843]** |
| **Read recall** | **0.316 [0.280, 0.354]** |
| Passages read, mean | 4.1 (10,995 characters) |

**After the fourth round of labels** the same search has hit@10 0.884, nDCG@10 0.440, read hit 0.779 and read recall 0.311. Everything above and in round 1 is as it was measured then.

**After the fifth round** it has hit@10 0.848, nDCG@10 0.404, read hit 0.747 and read recall 0.258, now over 178 questions. Again the search did not change: the round found 420 more pieces of evidence, most of which it misses. **The tables of round 2 use these labels,** so compare them with each other, not with round 1.

**With the app's new limits** (24,000 characters, 12 passages) and all labels up to the sixth round, read hit is 0.837 [0.781, 0.888] and read recall 0.393 [0.357, 0.430]; the order is the same. Everywhere else in rounds 1 to 3, "the app" and "today" mean the old limits.

The search did not change, but the values in the tables are up to 0.03 lower than when they were first measured (nDCG@10 was 0.456, read recall 0.331): the third round found more evidence that this search misses.

A hit asks for an answer when the question has one, else for help. For the 118 questions that do have an answer in the collection, one is read for 99 (84%). Of all 196 questions, that is half.

Recall is lower than in the first look at 45 questions (read recall 0.492) because the pool is deeper now: a question has 10 pieces of evidence at the median. Do not compare the two.

| Questions | All | With an answer | With evidence | Read hit | Read recall | nDCG@10 |
|---|---:|---:|---:|---|---|---|
| Training | 68 | 40 | 57 | 0.825 [0.719, 0.912] | 0.343 [0.280, 0.413] | 0.462 [0.403, 0.521] |
| Food and drink | 36 | 24 | 31 | 0.806 [0.645, 0.935] | 0.336 [0.245, 0.439] | 0.462 [0.378, 0.546] |
| Supplements | 20 | 17 | 20 | 0.900 [0.750, 1.000] | 0.364 [0.294, 0.441] | 0.532 [0.469, 0.594] |
| Body weight | 20 | 15 | 20 | 0.800 [0.600, 0.950] | 0.255 [0.170, 0.360] | 0.483 [0.371, 0.598] |
| Health, recovery, special groups | 52 | 22 | 44 | 0.659 [0.523, 0.795] | 0.274 [0.202, 0.354] | 0.350 [0.289, 0.412] |
| Worded short | 16 | 11 | 15 | 0.733 [0.467, 0.933] | 0.276 [0.168, 0.408] | 0.450 [0.313, 0.587] |
| Worded in detail | 156 | 90 | 138 | 0.790 [0.725, 0.855] | 0.332 [0.289, 0.377] | 0.443 [0.404, 0.480] |
| Worded vaguely | 24 | 17 | 19 | 0.789 [0.579, 0.947] | 0.231 [0.177, 0.287] | 0.444 [0.360, 0.522] |

The groups are small and their intervals overlap, so only one thing stands out: health, recovery and special groups have the lowest scores, and only 22 of their 52 questions have an answer in the collection at all.

**Out of scope.** The search has no lower limit, so it always returns passages; only the planner keeps a question out. The best similarity separates the two groups well: median 0.596 out of scope against 0.727 for questions with evidence, and in 96% of pairs the right one is higher. Three of 18 are above the lowest 5% of the others. No threshold was chosen.

**The 37 older questions** (`old-questions.ts`), whose labels only name a work and which are searched as written: the work is among the first 10 for 36, among the first 5 for 26, and is read for 26. With 24,000 characters it is read for 33.

### Why an answer is not read

| Cause | Questions of 196 |
|---|---:|
| An answer is read | 99 (2 of them only if the planner had searched) |
| **Not found in any pool:** the collection only helps | 54 |
| **Not found in any pool:** no evidence at all | 24 |
| Planner's query off target: the user's own words read an answer | 4 |
| Found, but cut by the 12,000 characters | 5 |
| Found, but ranked too low | 6 |
| Not found by either search | 4 |

- **78 of the 97 misses are the collection's, not the search's.** "Not found in any pool" means that no search had an answer among the passages that were judged. One that none of them finds can still be there.
- Each miss has one cause, the first that fits in the order of the table. Of the four queries that are off target, two lose the answer altogether (`r074`: "stronger, not bigger" became "neural adaptations", and `r244`). For the other two the answer stands in place 5 and 6.
- The user's own words were not judged in full, so four is the least.
- The larger loss is a quieter one: an answer is usually read, but only a third of the known evidence is.

### What some settings do

Difference from the shipped search on the same 172 questions. In **bold** the interval does not hold zero. The limit, the weight and the words of BM25 are in [round 1](#round-1-settings-and-what-a-larger-collection-adds).

| Setting | Read hit | Read recall | nDCG@10 | Not judged, among those read |
|---|---|---|---|---:|
| Weight 0 (BM25) | **-0.157 [-0.233, -0.081]** | **-0.100 [-0.133, -0.069]** | **-0.129 [-0.159, -0.098]** | 0 of 773 |
| 30 candidates of each search | -0.041 [-0.099, 0.017] | -0.012 [-0.046, 0.022] | +0.007 [-0.012, 0.028] | 11 of 784 |
| The user's words as the query | **-0.134 [-0.203, -0.064]** | **-0.109 [-0.147, -0.072]** | **-0.155 [-0.185, -0.125]** | 273 of 751 |

- With weight 0 or 1 the app's ranking still puts the passages of the other search at the end when places are left, and the runner does the same.
- More than a third of what the user's own words find was never judged and counts as wrong, so that loss is smaller than it looks.

## Goal and order of the experiments

**Goal:** a better search and better answers for what they cost. Every experiment reports both sides:

- **Result:** recall@10, nDCG@10, read hit and read recall, with intervals; answer quality for the final combination.
- **Cost:** time for one question, requests or money, text sent to the model, memory, index size.

| # | Experiment | Expected for the result, from the errors | Expected cost | New embeddings |
|---|---|---|---|---|
| 0 | **Larger collection**: [compared offline](#b-what-a-larger-collection-would-add), [not shipped](./kb-expansion.md) | 77 of 97 misses have no answer in the collection. [Step 1 of the list to ship holds one for about half of them](#b-what-a-larger-collection-would-add). New passages can also push old ones down, which `--sizes` shows | Index and memory grow with the passages; longer start | The new works |
| 1 | **Character limit and number of passages**: [done](#a-settings) | Read recall +0.174 and read hit +0.093 with 24,000 characters and up to 12 passages | About twice the text for each answer, and [no later first word](#result). No request, no memory | No |
| 2 | **Fusion weight, and words of BM25**: [done](#a-settings) | No gain in what the coach reads. Left as it is | None | No |
| 3 | **Embedding model**: `gemini-embedding-2` against today's `gemini-embedding-001`, on today's 233 works | Unknown. It comes before chunking, so that later embeddings are made once, with the better model | 4,064 embeddings, about 5 days of the free quota. Nothing at run time with the same dimensions | **All** |
| 4 | **Chunking**: [compared under the 0.6B](#b-chunking) | Pieces of about 1,800 characters: read recall +0.118 at 24,000 characters, +0.067 with only the labels from before the fifth round. Handing over the passage around them shows no gain. To be confirmed with Gemini's vectors. Headings and added context are not tried | 8,648 embeddings, 9 days of the free quota; 7 MB more vectors; about 22 pieces for each answer | **All** |
| 5 | **Reranker**: [done](#a-reranking), but for Gemini as the picker | The two good ones sort better, but the coach reads no more answers; the one that fits into the function makes it worse | Time in every search, and a graphics card or one request for each search | No |
| 6 | **Query wording** | Little: 4 answers are lost by the planner's query and 4 are not found by either search. The user's words alone are far worse | A longer prompt, or one more request | Queries only |
| 7 | **The best combination** | Single gains do not simply add up, so it is measured as a whole | All of the above together | No |

A change that gains nothing clear is left out when it costs something. Of two that gain the same, the cheaper one is taken.

**At the end** the combination is scored once on the test part, against the shipped search. Then it is checked on real coach answers: the same development questions answered by the coach with both settings, compared without knowing which is which, for whether the question is answered, whether the works support it, and whether it is safe. This works as in [the test of the research](./coach-research-eval.md), which needed 2 requests for an answer: about 160 for 40 questions.

For step 3, from [Google's page](https://ai.google.dev/gemini-api/docs/embeddings): the newer model is stable, reads up to 8,192 tokens and gives 128 to 3,072 dimensions. It has no `task_type`. The task is written into the text: `task: search result | query: ...` for a query and `title: ... | text: ...` for a passage. The vectors of the two models cannot be mixed, so all passages and all queries have to be made again. Compare both at 768 dimensions with the same passages, questions and settings, and judge what is new in the first places before comparing. The longer window is no gain for today's passages, which are all below 2,000 tokens; it matters only for larger ones. No request has been made for this yet.

New embeddings are the scarce part: the free tier allows 1,000 a day by [our notes](../rag/eval/README.md); [Google's page](https://ai.google.dev/gemini-api/docs/rate-limits) names no number for it. Embedding today's 4,064 passages again takes 5 days, and 50,000 would take 50. Try chunking with a local embedding model first, comparing old and new cuts under the same model, and use Gemini only for the winner.

Repeat steps 1 and 2 when the collection has grown: both depend on how crowded the first places are.

## Round 1: settings, and what a larger collection adds

December 27, 2026. Development part only, no request to a model, nothing changed in the app. Run it with [`settings.ts`](../web/lib/ai/eval/retrieval/settings.ts) (about 40 seconds).

**Recommended: give the coach up to 24,000 characters and 12 passages, and leave the ranking as it is.** An answer is then read for 107 questions, not 99, and half of the known evidence, not a third. It costs about 2,600 more tokens for each answer.

### A. Settings

Today's 233 works, 196 questions. Hit and recall are over the 172 with evidence, with the paired 95% interval of the difference from the app. In **bold** it does not hold zero.

**The limit, with the order of today.** hit@10 (0.890) and nDCG@10 (0.444) are the same in every row, because the order is.

| Characters, passages | Read hit | Read recall | Answer read, of 196 | Characters given, median / 95% | Tokens, about |
|---|---|---|---:|---:|---:|
| **12,000, 3 to 8 (the app)** | 0.785 | 0.316 | 99 | 11,165 / 11,942 | 2,400 / 2,560 |
| 12,000, 10 | 0.785, 0 | 0.320, **+0.003 [0.001, 0.007]** | 99 | 11,360 / 11,944 | 2,440 / 2,560 |
| 16,000, 10 | 0.820, **+0.035 [0.012, 0.064]** | 0.382, **+0.066 [0.053, 0.079]** | 101 | 15,125 / 15,955 | 3,250 / 3,420 |
| 20,000, 12 | 0.843, **+0.058 [0.023, 0.093]** | 0.447, **+0.130 [0.114, 0.147]** | 102 | 19,209 / 19,962 | 4,120 / 4,280 |
| 24,000, 3 to 8 | 0.855, **+0.070 [0.035, 0.110]** | 0.462, **+0.146 [0.126, 0.165]** | 105 | 21,811 / 23,700 | 4,680 / 5,090 |
| **24,000, 12** | 0.878, **+0.093 [0.052, 0.140]** | 0.490, **+0.174 [0.154, 0.194]** | 107 | 23,207 / 23,950 | 4,980 / 5,140 |

- **The limit binds almost always:** today it leaves out a passage for 194 of the 196 questions. So the number of passages hardly matters at 12,000. At 24,000 it does: 12 instead of 3 to 8 gives 0.028 more read recall.
- The number shown is the smallest whose read recall is within 0.005 of the best at that limit. 5, 6, 8, 10, 12 and 15 were tried.
- The gain holds in both halves of the questions: +0.186 [0.156, 0.217] and +0.162 [0.139, 0.186] in read recall for the last row.
- More text can only raise these two measures. Whether the answers get better is measured in [round 3](#round-3-real-answers-with-twice-the-text).
- Tokens are counted with Qwen's tokenizer, 4.66 characters each. Gemini's count can differ.

**The order.** BM25 with the words as in the app or in lower case without punctuation (plain), weights of the vectors from 0.5 to 1, 10 or 25 candidates of each search: 24 orders. The difference from the app, with 12,000 characters unless named:

| Words, weight, candidates | nDCG@10 | hit@10 | Read hit | Read recall | Read hit, both with 24,000 and 12 | Answer read, 12,000 / 24,000 |
|---|---|---|---|---|---|---:|
| **App, 0.5, 10 (the app)** | 0.444 | 0.890 | 0.785 | 0.316 | 0.878 | 99 / 107 |
| App, 0.5, 25 | +0.013 [-0.005, 0.033] | +0.023 [0.000, 0.052] | -0.029 [-0.087, 0.029] | -0.006 [-0.041, 0.027] | -0.006 [-0.041, 0.035] | 92 / 104 |
| Plain, 0.5, 10 | +0.010 [-0.007, 0.028] | +0.006 [-0.029, 0.041] | +0.006 [-0.029, 0.047] | +0.005 [-0.011, 0.022] | 0.000 [-0.035, 0.035] | 97 / 107 |
| Plain, 0.5, 25 | +0.019 [0.000, 0.038] | +0.012 [-0.023, 0.047] | -0.012 [-0.070, 0.047] | -0.009 [-0.043, 0.024] | -0.017 [-0.064, 0.029] | 95 / 104 |
| **Plain, 0.9, 25** (best nDCG@10) | **+0.044 [0.019, 0.067]** | **-0.064 [-0.105, -0.023]** | -0.012 [-0.064, 0.041] | -0.003 [-0.036, 0.028] | **-0.052 [-0.099, -0.006]** | 96 / 102 |
| 1 (vectors), 10 or 25 | +0.028 [-0.001, 0.056] | **-0.076 [-0.122, -0.035]** | -0.017 [-0.070, 0.035] | +0.002 [-0.030, 0.031] | not looked at | 95 / not looked at |

- **The best order by nDCG@10 is not taken.** The rule, fixed before any score of this table was seen, was to choose by nDCG@10 on one half of the questions and measure on the other. That gain is real: +0.034 [0.009, 0.058] over both halves. But it does not reach the coach: no order reads more evidence, and this one finds an answer less often. Read hit was the check that nothing breaks, and it failed.
- **Weights from 0.6 on find an answer less often among the first 10.** With 10 candidates every one of them loses 0.076 in hit@10, because a passage that only BM25 finds then falls behind all that the vectors find. With 25 candidates the loss is 0.035 to 0.064, and not always shown.
- **Plain words make no difference that can be shown,** neither better nor worse. They would make `passages.json.gz` smaller, 4.5 instead of 5.0 MB. That is no reason for a change now, but one to try again when the index is built anew for other reasons.
- **Not tried:** stemming, because the runner has none; and joining several searches, because the planner never wrote more than one for these questions.
- Nothing that these orders show among the first 10 is unjudged, except one passage with the app's words and 25 candidates.

**Cost besides the text:** no setting needs a request more or another index, and `vectors.bin` stays at 6.2 MB. One search takes 4 ms in the runner with every order (95%: 5 ms), so no difference in time was measured. With twice the text the first word does not come measurably later ([round 3](#result)).

### B. What a larger collection would add

**This says what could be found, not what the app would find.** Other searches were used than the app's, and how much a larger collection pushes down was not measured.

For 79 questions no search had found an answer in today's works. They were searched in the [collection of 2,730 works](./kb-expansion.md) with the 0.6B, BM25 with plain words, and the 4B (30,720 of the 35,135 passages), and the first 10 of each were judged. The questions still open were then searched once more in the works of the list to ship (B) and of its step 1 alone.

| Questions about | Without an answer before | Today's 233 works | With step 1 (326 more) | With all of B (583 more) | With all 2,730 |
|---|---:|---:|---:|---:|---:|
| Food and drink | 13 | 1 | 12 | 13 | 13 |
| Supplements | 3 | 0 | 1 | 1 | 2 |
| Body weight | 5 | 0 | 2 | 3 | 4 |
| Training | 28 | 0 | 9 | 11 | 15 |
| Health, recovery, special groups | 30 | 0 | 15 | 17 | 23 |
| **All** | **79** | **1** | **39** | **45** | **57** |
| Without 9 weak ones | 79 | 0 | 33 | 39 | 48 |

- **Step 1 brings most of it:** 39 of the 57, for 2,171 passages. The rest of B adds 6, the other 1,914 works 12.
- Every answer that was found was read once more, not blind. For 9 questions it is weaker than the rules ask (`r025`, `r113`, `r140`, `r147`, `r224`, `r236`, `r244`, `r313`, `r353`); `r147` was added after a review, because its guidelines do not name walking. The labels were left as they are; the last row counts without them.
- Two answers need care when the coach uses them: `r313` ("my back went out") rests on general advice for sprains, not on advice for the back, and the tip sheet behind `r209` (skipping the cool down) promises more against injuries than reviews show.
- The answer in today's works (`r244`) came up while the settings were judged. Round 2 found another there, for `r199` (is a 10 minute workout better than nothing), which the table does not count.

**Other works that would add most.** Outside B no work answers more than one of the open questions. These nine are clear answers:

| Question | Work |
|---|---|
| `r048` fasted cardio in the morning | PMC13814716, trial of exercise timing |
| `r068` full body or push pull legs | PMC8372753, trial of split and full body |
| `r108` train again while still sore | PMC12358485, trial on soreness |
| `r110` sauna after training | PMC12488549, systematic review of heat after exercise |
| `r122` shin splints | PMC7602098, systematic review of the condition in runners |
| `r219` hold the breath on heavy lifts | PMC13097349, trial of breathing in squats |
| `r223` is tabata legit | PMC13840725, trial of intervals |
| `r315` stiff neck from the computer | PMC11658605, systematic review of neck exercises |
| `r335` only one sport for kids | PMC12582918, on examining young athletes |

**What is still missing.** 22 questions have no answer in any of the 2,730 works, as far as these searches show:

| Topic | Questions | What is asked |
|---|---:|---|
| Technique and choice of exercise | 5 | Rows or pulldowns, the best curl, elbows on the bench press, heels that come up in a squat, checking one's own form |
| Running and endurance | 4 | Out of breath after 2 minutes, pace of easy runs, getting fitness back, intervals per week |
| Pain, soreness, illness | 4 | Shoulder that pinches overhead, how sore is too sore, training with a cold, how risky lifting is beside other sports |
| Training methods and progress | 4 | Pyramid sets, burn and pump as a sign, a first 100 kg bench press, rest days |
| Everyday facts | 3 | Walking after dinner and blood sugar, ab exercises and belly fat, creatine on rest days |
| Habits | 2 | How long until it is a habit, the same time every day |

Most of these are practical how-to questions, which research papers rarely answer. Guides of public bodies or texts of our own would fit better than more reviews.

| Cost | Today | With step 1 | With all of B | With all of A |
|---|---:|---:|---:|---:|
| Passages | 4,133 | 6,304 | 8,440 | 35,204 |
| Index in the app | 11 MB | 17 MB | 23 MB | 94 MB |
| New Gemini embeddings | | 2,171 | 4,307 | 31,071 |

The passages and sizes are those of [the list](./kb-expansion.md), cut anew, so today's works give 4,133 there and 4,064 in the shipped index.

### What to try next

The best a reranker could do, with the candidates sorted by the labels themselves. This is a ceiling, not a forecast:

| Text given | Order | Read hit | Read recall | Answer read |
|---|---|---:|---:|---:|
| 12,000, 3 to 8 passages | The app's | 0.785 | 0.316 | 99 |
| 12,000, 3 to 8 passages | Perfect, 10 candidates of each search | 0.930 | 0.491 | 112 |
| 24,000, 12 passages | The app's | 0.878 | 0.490 | 107 |
| 24,000, 12 passages | Perfect, 10 candidates of each search | 0.930 | 0.674 | 112 |
| 24,000, 12 passages | Perfect, 25 candidates of each search | 0.953 | 0.744 | 115 |

1. **Ship step 1 of the larger collection.** It can give answers to more questions than any setting: up to 39 against 8. (Decided against on December 28, 2026: the live library [stays at 233 works](./kb-expansion.md).)
2. **A reranker, against the larger limit.** A perfect one reads as much evidence in 12,000 characters as today's order in 24,000. So it is worth a try at 12,000 and 16,000 characters first, where it could save the text that the recommended setting costs.
3. **Smaller chunks,** for the same reason: more evidence in the same text. ([Round 2](#round-2-reranking-and-chunking) tried this and the rerankers.)
4. **Real answers with 12,000 and 24,000 characters:** [done](#round-3-real-answers-with-twice-the-text). They are a little better, and not later.

## Round 2: reranking and chunking

December 27, 2026. Development part only, no request to a model, nothing changed in the app.

**Recommended now: up to 24,000 characters and 12 passages, the order of today, no reranker, today's cut (3,500 / 100).** This is the only setting measured with the app's own vectors.

**Recommended next: cut the works into pieces of about 1,800 characters, embed them with Gemini once and measure again.** Under the open 0.6B model this cut gives the coach more evidence in the same text: read recall +0.118 with all labels, and a cautious +0.067 [0.035, 0.100] with only the labels from before the fifth round. That is a result for the 0.6B. **It is not shown for Gemini's vectors**, so the app's cut should not change before that check.

| Measured with the app's vectors | Read hit | Read recall | Answer read, of 196 | Cost against today |
|---|---:|---:|---:|---|
| The app today | 0.747 | 0.258 | 99 | |
| **Recommended now** | 0.837, **+0.090 [0.051, 0.135]** | 0.399, **+0.141 [0.124, 0.158]** | 107 | About 2,600 more tokens for each answer. No request, no memory, no new embeddings |

| Measured with the 0.6B, 24,000 characters | Read hit | Read recall | Answer read, of 196 | Cost against today's cut |
|---|---:|---:|---:|---|
| Today's cut | 0.815 | 0.352 | 107 | |
| **1,800, to be confirmed** | 0.876, **+0.062 [0.011, 0.112]** | 0.470, **+0.118 [0.087, 0.151]**; cautious: **+0.067 [0.035, 0.100]** | 112 | 8,648 Gemini embeddings once (9 days of the free quota), 7 MB more vectors in memory. The same text for the coach, in about 22 pieces instead of 9 |

**The rule, written down before any score was seen:** compare at the same number of characters given to the coach. Choose by read recall, with read hit as the check, and nDCG@10 only for the order. When no difference is shown, the cheaper option wins.

### A. Reranking

A reranker reads the question and each candidate together and sorts the candidates anew. Its order replaces the app's.

**What could run in the function.** A Vercel function on the free plan has [2 GB of memory and 1 CPU](https://vercel.com/docs/functions/configuring-functions/memory), a [bundle of up to 250 MB](https://vercel.com/docs/functions/limitations) and [4 hours of active CPU a month](https://vercel.com/docs/plans/hobby). `onnxruntime-node` takes 48 MB for Linux alone, and the index 11 MB.

| Model | Size of the file | Reads | Published, nDCG@10 | Fits |
|---|---:|---:|---|---|
| [ms-marco-MiniLM-L6-v2](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2), 22.7 million parameters | 23 MB (8 bit) | 512 tokens | 74.3, TREC DL 2019 | Yes |
| [gte-reranker-modernbert-base](https://huggingface.co/Alibaba-NLP/gte-reranker-modernbert-base), 149 million | 151 MB (8 bit) | 8,192 | 56.7, BEIR | By size, just |
| [Qwen3-Reranker-0.6B](https://huggingface.co/Qwen/Qwen3-Reranker-0.6B), 0.6 billion | 1.2 GB | 32,000 | 65.8, MTEB-R | No |

All three are under Apache 2.0. The three published numbers are from different sets and cannot be compared.

**Long passages.** A passage has 2,704 characters on average, and MiniLM reads 512 tokens together with the question. So a longer passage is cut into windows that overlap by a quarter, and **the best window counts**. gte and Qwen read every passage whole.

**Result,** 196 questions, 178 with evidence, all on the labels of the fifth round. The difference is to the app's order **at the same limit**, with its paired 95% interval; in **bold** it does not hold zero. Each compares with the planner's query. Qwen and gte ran with their original weights on a T4, MiniLM with its 8-bit file on the CPU. The candidates are the app's own, from Gemini's vectors, so **this table holds for the app**.

| First 20 candidates (10 of each search) | Characters, passages | Read hit | Read recall | Answer read |
|---|---|---|---|---:|
| **The app's order** | 12,000, 10 | 0.747 | 0.261 | 99 |
| | 16,000, 10 | 0.781 | 0.312 | 101 |
| | 24,000, 12 | 0.837 | 0.399 | 107 |
| **Qwen3-Reranker-0.6B** | 12,000, 10 | 0.753, +0.006 [-0.051, 0.056] | 0.265, +0.004 [-0.020, 0.026] | 99 |
| | 16,000, 10 | 0.775, -0.006 [-0.056, 0.045] | 0.322, +0.010 [-0.016, 0.035] | 101 |
| | 24,000, 12 | 0.826, -0.011 [-0.045, 0.022] | 0.429, **+0.030 [0.008, 0.051]** | 105 |
| **gte** | 12,000, 10 | 0.775, +0.028 [-0.022, 0.079] | 0.276, +0.016 [-0.013, 0.045] | 101 |
| | 16,000, 10 | 0.815, +0.034 [-0.017, 0.084] | 0.328, +0.016 [-0.011, 0.045] | 106 |
| | 24,000, 12 | 0.831, -0.006 [-0.045, 0.034] | 0.421, +0.022 [-0.005, 0.049] | 107 |
| **MiniLM** | 12,000, 10 | 0.719, -0.028 [-0.084, 0.028] | 0.235, -0.026 [-0.056, 0.001] | 96 |
| | 16,000, 10 | 0.758, -0.022 [-0.079, 0.034] | 0.282, **-0.030 [-0.061, -0.002]** | 102 |
| | 24,000, 12 | 0.781, **-0.056 [-0.101, -0.011]** | 0.368, **-0.031 [-0.061, -0.005]** | 104 |

| The order alone, nDCG@10 (the app: 0.404) | First 20 | 25 + 25 |
|---|---|---|
| Qwen3-Reranker-0.6B | 0.444, **+0.040 [0.016, 0.065]** | 0.436, **+0.032 [0.004, 0.062]** |
| gte | 0.452, **+0.048 [0.021, 0.075]** | 0.424, +0.020 [-0.008, 0.049] |
| MiniLM | 0.409, +0.005 [-0.020, 0.030] | 0.395, -0.009 [-0.037, 0.018] |

With 25 + 25 candidates no reranker adds read recall that can be shown at any limit: at 24,000 characters Qwen has +0.019 [-0.011, 0.048], gte -0.003 [-0.031, 0.026] and MiniLM **-0.049 [-0.081, -0.019]**. Two of the passages that were read count as unjudged there, because they repeat judged ones almost word for word. With the first 20 it is one read passage each for Qwen, gte and MiniLM at 24,000 characters, and one for gte at 16,000. That is too few to matter.

- **Qwen and gte sort better, but no difference is shown in how many answers the coach reads.** The intervals are wide; the largest difference is gte at 16,000 characters, 106 against 101, +0.026 [-0.010, 0.061]. Good passages move up inside a set that it mostly reads anyway. The one gain in what is read is Qwen's +0.030 at 24,000 characters. It is small beside the smaller cut, one of twelve comparisons of these two models, and read hit does not follow it.
- **Neither can run in the app.** Qwen is five times the size of a whole bundle, and gte would be too slow on the function's CPU (below). A service with a graphics card would have to be paid for or kept awake. For this gain that is not worth it.
- **MiniLM, the one that fits, makes what the coach reads worse** at 16,000 and 24,000 characters; at 12,000 no difference is shown. A likely reason, not tested: it was trained on short web passages for web searches.
- **The 8-bit file of gte is not the original.** Its scores order the same candidates differently (rank correlation 0.59 to 0.94 in the check before the run). On 130 questions, with the labels of the fourth round, it showed no difference from the app's order, and nDCG@10 was -0.006 [-0.035, 0.023]. The gain in the order belongs to the original weights only.
- Measured with the labels of the fourth round and not repeated: MiniLM with the first window alone, or with the user's own words instead of the planner's query, was no better either.
- The labels favour the app's order a little: answers found since the fourth round had a stricter test. The same holds for today's cut below.

**Cost for one question on a T4:** Qwen about 5.4 s and gte about 1.1 s for 43.5 candidates; for the first 20 (17.8 on average) that is about 2.2 s and 0.4 s, worked out from the time for each pair.

**On one thread of the computer here** (Ryzen 7 H 260); a thread at Vercel can be slower.

| | MiniLM, 20 candidates | MiniLM, 50 | gte (8 bit), 20 |
|---|---:|---:|---:|
| Time, median / longest | 5.4 / 6.7 s | 12.0 / 15.4 s | about 20 s |
| Memory of the process | 170 MB | 190 MB | 1.1 GB |
| Start of the model | 1.3 s | 1.3 s | not measured |
| Questions in the 4 free hours of CPU a month, about | 2,700 | 1,200 | 700 |

MiniLM ran in Node with `onnxruntime-node`, one window after the other, 5 questions. gte ran in Python, so its memory in Node can be lower; its time is worked out from 10 candidates (9.8 s). Even the small model would keep a user waiting for more than 5 seconds before the coach starts.

**One request to Gemini that picks: designed, not run.** After the search, one more request goes to the coach's own model, [`gemini-3.5-flash-lite`](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite). It gets the question, the planner's query and the numbered candidates in full. It returns up to 12 numbers in order, as structured output. The passages come from the index, never from its reply. On an error, a wrong number, or after a short time limit, the app's order is used.

| | First 20 | 25 + 25 |
|---|---:|---:|
| Candidates, mean | 17.8 | 43.5 |
| Text sent, median | 51,000 characters, about 11,000 tokens | 127,000 characters, about 27,200 tokens |
| 95% stay below | 13,000 tokens | 31,500 tokens |
| At the [paid price](https://aistudio.google.com/docs/pricing) ($0.30 in, $2.50 out for a million tokens) | $0.003 a question | $0.008 a question |
| Requests for a coach answer | 3 instead of 2 | 3 instead of 2 |
| **Requests to test it** | **196** | **196** |

- Both sets need 392 requests, plus repeats after errors. By [our notes](../AGENTS.md) the model has 500 free ones a day, shared with the app, so the test should be spread over days or done with one set only.
- In use it would take the third request of every answer that searches from the same 500, and the user would wait for it before the first word. How long was not measured.
- **If it is tried, then with the first 20 first.** A perfect order would read 0.491 of the evidence in 12,000 characters, against 0.316 (round 1), so there is something to win, but no reranker here found it.

### B. Chunking

**Pieces of about 1,800 characters win under the 0.6B.** The cuts have to be compared under one vector model, and Gemini's vectors exist only for today's cut. So all were embedded with Qwen3-Embedding-0.6B and searched as the app does it, vectors and BM25 together at 0.5.

| Cut | Pieces | Characters, mean | Vectors in the app (768) | New Gemini embeddings for it | Days of the free quota (1,000 a day) |
|---|---:|---:|---:|---:|---:|
| **3,500 / 100 (today)** | 4,064 | 2,704 | 6.2 MB | 0 | 0 |
| 1,800 / 100 | 8,648 | 1,275 | 13.3 MB | 8,648 | 9 |
| 1,000 / 100 | 16,306 | 680 | 25.0 MB | 16,306 | 17 |

The text itself stays at about 3.5 MB. The vectors are held in memory too. Handing over today's passage around a small piece costs the same as the small cut.

**So that no cut wins or loses only by the labels:**

1. **The same text.** Today's passages leave out parts of some works. Every other cut is made from exactly the text they cover.
2. **Evidence is a quote, not a passage.** It counts as read in any cut that holds its words. Pieces that touch are put together first, because a quote that was cut in two was read when both halves were.
3. **The same characters** are given to the coach, and each search puts forward the same amount of text: 10 pieces of today, 21 of about 1,800, 40 of about 1,000.
4. **What nobody read is judged as the passage of today around it,** never as a piece. So all cuts are measured with one set of labels.
5. **A check without a change:** today's size cut anew (`3,500, anew`) differs only in where the borders fall. What it wins or loses is noise.

**Result with the 0.6B,** 196 questions, 178 with evidence, labels of the fifth round. No piece counts as unjudged, but at 24,000 characters 45 of 4,282 pieces of the 1,800 cut and 15 of 7,573 of the 1,000 cut reach into a passage nobody read. They count as judged because they hold known evidence; more evidence there could only help the smaller cuts. The pieces fill the limit; their number is not capped, also not for today's cut. The difference is to today's cut **at the same characters**.

| Cut | Characters | Read hit | Read recall | Answer read | Pieces read, of works |
|---|---|---|---|---:|---:|
| **Today's (3,500)** | 12,000 | 0.708 | 0.231 | 95 | 4.9 of 3.2 |
| | 16,000 | 0.742 | 0.276 | 101 | 6.3 of 3.9 |
| | 24,000 | 0.815 | 0.352 | 107 | 9.1 of 5.1 |
| **1,800** | 12,000 | 0.758, +0.051 [-0.011, 0.112] | 0.307, **+0.076 [0.049, 0.104]** | 100 | 12.1 of 7.0 |
| | 16,000 | 0.809, **+0.067 [0.017, 0.118]** | 0.360, **+0.084 [0.055, 0.112]** | 106 | 15.3 of 8.3 |
| | 24,000 | 0.876, **+0.062 [0.011, 0.112]** | 0.470, **+0.118 [0.087, 0.151]** | 112 | 21.8 of 11.0 |
| **1,000** | 12,000 | 0.770, +0.062 [-0.006, 0.129] | 0.334, **+0.103 [0.067, 0.139]** | 101 | 20.8 of 10.3 |
| | 16,000 | 0.803, **+0.062 [0.006, 0.124]** | 0.401, **+0.125 [0.090, 0.161]** | 105 | 26.9 of 12.8 |
| | 24,000 | 0.860, +0.045 [-0.006, 0.096] | 0.498, **+0.146 [0.112, 0.182]** | 110 | 38.6 of 16.5 |
| 1,800 to search, today's passage to read | 12,000 | 0.691, -0.017 [-0.079, 0.045] | 0.224, -0.007 [-0.028, 0.013] | 92 | 4.5 of 3.1 |
| | 16,000 | 0.730, -0.011 [-0.067, 0.045] | 0.271, -0.005 [-0.031, 0.020] | 97 | 5.8 of 3.9 |
| | 24,000 | 0.803, -0.011 [-0.056, 0.034] | 0.354, +0.002 [-0.021, 0.027] | 104 | 8.7 of 5.3 |
| 1,000 to search, today's passage to read | 12,000 | 0.629, **-0.079 [-0.146, -0.017]** | 0.221, -0.010 [-0.038, 0.017] | 84 | 4.5 of 3.2 |
| | 16,000 | 0.680, **-0.062 [-0.118, -0.006]** | 0.260, -0.016 [-0.046, 0.014] | 92 | 5.9 of 3.9 |
| | 24,000 | 0.775, -0.039 [-0.096, 0.017] | 0.343, -0.009 [-0.041, 0.023] | 105 | 8.7 of 5.3 |

**Does the gain rest on the new labels?** The fifth round was a little too generous, and only the smaller cuts read its evidence at 24,000 characters. So the result was worked out again with less of it:

| 24,000 characters, against today's cut | 1,800, read recall | 1,800, read hit | 1,000, read recall |
|---|---|---|---|
| All labels (the table above) | **+0.118 [0.087, 0.151]** | **+0.062 [0.011, 0.112]** | **+0.146 [0.112, 0.182]** |
| 27% of the new grade 1 taken away (Opus gave 0 to 9 of Sonnet's 33) | **+0.110 [0.078, 0.142]** | **+0.056 [0.006, 0.107]** | **+0.132 [0.099, 0.168]** |
| Half of all new evidence taken away | **+0.095 [0.066, 0.127]** | +0.051 [0.000, 0.102] | **+0.118 [0.083, 0.154]** |
| Only evidence from before the fifth round | **+0.067 [0.035, 0.100]** | +0.023 [-0.023, 0.070] | **+0.078 [0.041, 0.116]** |

The gain in read recall holds in every row. The gain in read hit at 24,000 characters is not shown without the new labels. The last row is strict on the smaller cuts, because what only they found counts as nothing.

- **1,800 and not 1,000.** At 24,000 characters, the recommended limit, 1,000 against 1,800 has +0.028 [-0.000, 0.056] in read recall and -0.017 [-0.062, 0.028] in read hit: no difference shown, so the cheaper cut wins by the rule. At 16,000 the 1,000 cut does read more (+0.041 [0.010, 0.073]). It needs almost twice the embeddings and vectors, and gives the coach 39 scraps to work with.
- **It could also save text.** 1,800 at 16,000 characters reads about as much as today's cut at 24,000 (read recall 0.360 and 0.352, read hit 0.809 and 0.815).
- **The gain seems to come from reading less around the evidence, not from finding better passages.** When today's passage around the best small pieces is handed over, no gain is shown, and the 1,000 cut then loses read hit at 12,000 and 16,000 characters.
- **No growth in the number of answers is shown:** at 24,000 characters 1,800 gains 10 questions and loses 5, +0.026 [-0.010, 0.066]; 1,000 has +0.015 [-0.015, 0.051]. Most of the gain in read recall is more help and more works for the same question.
- **Not in these numbers:** whether the coach writes better answers from 22 short pieces than from 9 long ones. A short piece can lose what its paragraph was about, for example which group was studied.

**What holds only for the 0.6B.** Its vectors are weaker than Gemini's on our questions ([compared](#on-our-own-questions)), and a weaker model may gain more, or less, from short pieces. So neither the size of the gain nor the winner is proven for the app. What speaks for it: [BM25 alone](#a-preview-with-bm25-alone), which has no vectors, pointed the same way at 12,000 and 16,000 characters. **The check:** embed the 1,800 cut with Gemini (8,648 requests, 9 days of the free quota) and run `cuts.ts` on it. If step 3 (`gemini-embedding-2`) is still wanted, decide it first, so that the pieces are embedded only once.

**What would have to change in the app for it:** the index is built anew, each search puts forward about 21 pieces instead of 10, and up to about 25 pieces are given instead of 12, still within 24,000 characters.

#### A preview with BM25 alone

Made before the card was there, with the labels of the fourth round. This is not the app's search. Difference in read recall from today's cut:

| Cut | 12,000 characters | 16,000 | 24,000 | Not judged, of those read at 12,000 |
|---|---|---|---|---:|
| **Today's** | 0.218 | 0.284 | 0.370 | 22 of 827 |
| 3,500, anew | +0.013 [-0.002, 0.031] | -0.010 [-0.031, 0.006] | -0.008 [-0.022, 0.006] | 89 of 851 |
| **1,800** | **+0.056 [0.028, 0.085]** | **+0.039 [0.005, 0.072]** | +0.021 [-0.009, 0.048] | 466 of 1,845 |
| 1,000 | +0.036 [-0.005, 0.075] | +0.011 [-0.030, 0.050] | -0.024 [-0.063, 0.012] | 1,236 of 3,324 |
| 1,800 to search, today's passage to read | +0.003 [-0.025, 0.030] | -0.018 [-0.044, 0.007] | **-0.033 [-0.058, -0.010]** | 118 of 846 |
| 1,000 to search, today's passage to read | **-0.043 [-0.079, -0.009]** | **-0.046 [-0.081, -0.011]** | **-0.071 [-0.105, -0.038]** | 202 of 867 |

- Between a tenth and a half of what the other rows read was unjudged then, so their losses were not settled. The table above settles it for vectors and BM25 together. This preview was not judged to the end.
- Read hit changes in no row for 1,800 or 1,000 given as pieces. Handing over today's passage lowers it. For 1,800 the differences at the three limits are -0.035 [-0.087, 0.017], **-0.064 [-0.116, -0.012]** and -0.052 [-0.105, 0.000]; for 1,000 they are **-0.134 [-0.198, -0.076]**, **-0.093 [-0.157, -0.035]** and **-0.105 [-0.169, -0.041]**.
- 44 pieces of the 1,800 cut and 70 of the 1,000 cut first had a wrong place in their work, because their words stand there twice. Every piece has been checked since. The preview was made again and no number changed.

### What was not measured

| Not measured | What it would need |
|---|---|
| The 1,800 cut under Gemini's vectors | 8,648 embeddings, on the owner's word |
| Today's size cut anew under the 0.6B, as a measure of noise | A card for about 5 minutes. With BM25 it changed read recall by at most 0.013 |
| A reranker on the smaller pieces | A card, and judging again |
| Gemini as the picker | 196 or 392 requests, on the owner's word |
| Time and memory inside a real Vercel function | A deployment |
| Whether answers get better from smaller pieces | Real answers, compared blind as in [round 3](#round-3-real-answers-with-twice-the-text), which did it for the character limit |

**What the run took.** One free T4 at Kaggle, December 27, 2026: 0.70 hours of the weekly quota, with the check before it.

| Step | Work | Time |
|---|---|---:|
| 1 | The 1,800 cut / the 1,000 cut with the 0.6B | 8.0 / 7.2 min |
| 2 | Qwen3-Reranker-0.6B, 8,524 pairs (25 + 25) | 17.5 min |
| 3 | gte with its original weights, the same pairs | 3.6 min |
| 4 | The last 4,415 passages of the 4B, and the missing query vectors of both models | 28.5 min |

The kernel had two T4s, and steps ran side by side, so the times do not add up to the hours. Vectors made there and the ones stored before agree (cosine at least 0.99999).

```sh
python embed_experiment.py run --out c1000 c1800 --model Qwen3-Embedding-0.6B --dims 1024 --memory 0.9 --batch 32    # asked.json has to be in both
python rerank_experiment.py score --pairs pairs-p25.json --passages passages.jsonl --model Qwen3-Reranker-0.6B --out scores --batch 16
python rerank_experiment.py score --pairs pairs-p25.json --passages passages.jsonl --model gte-reranker-modernbert-base --out scores --batch 16
```

### Running it

```sh
cd rag    # the works' texts are not in git
python scripts/embed_experiment.py cut --again --texts <texts> --out <c1800> --size 1800    # --size 0: today's passages
python scripts/rerank_experiment.py score --pairs <pairs.json> --passages <passages.jsonl> --model <folder> --onnx <file> --out <scores>
cd ../web
npx tsx lib/ai/eval/retrieval/rerank.ts --pairs <pairs.json>              # what a reranker has to score
npx tsx lib/ai/eval/retrieval/rerank.ts --scores <scores>/<model>.jsonl
npx tsx lib/ai/eval/retrieval/cuts.ts --today <c0> --cuts <c1800>,<c1000> --words-only    # or --embed <query vectors>
```

Models as used: MiniLM `233902d`, gte `f7481e6`, both with the 8-bit file of their own page, gte also with its original weights; Qwen3-Reranker-0.6B `e61197e`.

## Round 3: real answers with twice the text

**Does the coach answer better with up to 24,000 characters and 12 passages (B) than with today's 12,000 and 3 to 8 (A)?** Rounds 1 and 2 only show that the text then holds more evidence. **[A little, yes](#result).** This test did not change the app; [the next change](../web/lib/ai/coach-limits.ts) did.

### The rule, written down before the first answer

**What is asked.** 100 of the 189 development questions in scope whose stored first step asks for a search, drawn with a fixed seed ([`data.ts`](../web/lib/ai/eval/answers/data.ts)). Each is answered once with A and once with B by the app's own answer step (`runAgent`), with its prompt, guards and time limits, for a user of whom nothing is known. The searches, their vectors and the index are the stored ones. Only the limit and the number of passages differ. A and B take turns in going first.

- **Only `gemini-3.5-flash-lite` answers.** A request that fails is sent again later. How often that was needed is reported for each arm.
- **A question is left out** when the model wants another search in either arm, because no vector is stored for it. The next one of the draw takes its place, and the number is reported.

**What is judged.** `claude-opus-5-6` and `claude-sonnet-5-6`, each in fresh sessions with one sheet, without the design, the arms or each other's work ([`sheets.ts`](../web/lib/ai/eval/answers/sheets.ts) holds their full instructions):

1. **Pairs.** Both answers as the user sees them, left and right at random, with all passages that either was given, each once. Which one serves the person better, or no real difference: in all, and for answering the question, being correct, and being useful and concise. 20 pairs come again on another sheet with the sides swapped.
2. **Claims.** Each answer alone, with exactly the passages it was given and their numbers. For every sentence that names a source: do those passages say it, does another given passage, or none?

**What counts.** All intervals are 95%, from drawing the questions again with replacement.

- **Main measure:** the overall verdict, +1 for B, -1 for A, 0 for no real difference, as the mean of both judges for each question.
- **B is better** when the interval of its mean is above 0 and each judge alone leans to B. **B is worse** when the interval is below 0, or the one for "correct" is. Anything else is **no difference shown**.
- **Unsupported claims:** the sentences of an answer that none of its passages holds, as the mean of both judges, B against A for each question. Clearly more or fewer means that the interval does not hold 0.
- **Slower:** the median of the differences in time to the first text.

| Result | Recommendation |
|---|---|
| B is better, without clearly more unsupported claims, and its first text comes at most 1 second later | Change the app to 24,000 and 12 |
| B is better, but later than that | Keep today's setting; 16,000 and 10 passages is the next to measure |
| No difference shown | **Keep today's setting,** because B costs more. Only when unsupported claims are clearly fewer, their share of all such sentences is not higher, and the first text comes at most 1 second later: change |
| B is worse, or has clearly more unsupported claims | Keep today's setting |

Reported besides, but not deciding: the questions where B adds a passage with a direct answer (grade 2) and those where it adds none, each judge alone with a sign test, tokens, length, and works cited. With 100 questions only a difference of about 0.2 in the main measure is found 4 times in 5, so "no difference shown" does not mean "the same".

### Result

December 27, 2026. **By the rule: B is better, so change the app to 24,000 characters and 12 passages.** The gain is small and only just shown. The first text does not come later, and unsupported claims do not rise. The change itself is not part of this test.

| 100 questions | A better | B better | No real difference | Sign test |
|---|---:|---:|---:|---:|
| `claude-opus-5-6` | 30 | 49 | 21 | p = 0.04 |
| `claude-sonnet-5-6` | 27 | 43 | 30 | p = 0.07 |

| B against A, both judges | All 100 | B adds a passage with a direct answer (28) | B adds none (72) |
|---|---|---|---|
| **In all (main measure)** | **+0.17 [0.01, 0.33]** | +0.27 [-0.04, 0.55] | +0.14 [-0.05, 0.32] |
| Answers the question | +0.09 [-0.01, 0.19] | +0.13 [-0.04, 0.29] | +0.08 [-0.06, 0.20] |
| Correct | +0.04 [-0.04, 0.13] | +0.05 [-0.05, 0.18] | +0.04 [-0.06, 0.15] |
| Useful and concise | +0.15 [-0.01, 0.31] | +0.25 [-0.05, 0.54] | +0.11 [-0.08, 0.29] |

- **It is close to the edge.** A sign-flip test of the main measure gives p = 0.04. With the 20 repeated pairs counted too it is +0.19 [0.03, 0.34]. Both judges prefer B on 40 questions and A on 24.
- **The gain is not shown to come from the added answers.** It points the same way in both parts, and neither is clear alone. Only 3 questions have a direct answer in B and none in A.
- "Correct" shows no difference: for four of five questions the judges find both answers equally right.

| Sentences that name a source | A | B |
|---|---:|---:|
| All | 163 | 182 |
| Unsupported, by Opus / Sonnet | 48 / 51 | 44 / 43 |
| Unsupported, by both | 44 | 38 |
| Share, mean of both judges | 30% | 24% |

**Unsupported claims: no difference shown,** -0.06 for each answer [-0.21, 0.08], and -6.5 points in the share [-15.5, 1.7]. The noise that more text could have brought is not seen. The share is high in both arms, and strict judging explains only part of it: in a later sample of 15 of these sentences, read with their passages, 8 really were unsupported and 2 partly; in 4 the wording was only too loose, such as a "may" that became a fact, and in 1 the judge was too strict. The user sees no source beside a sentence ([why](./coach-research-eval.md#the-decision-no-numbers-in-the-answer)).

| Cost for each answer, median | A | B | Median of the differences |
|---|---:|---:|---|
| Time to the first text | 0.97 s | 0.94 s | +0.02 s [-0.05, 0.09] |
| Time to the first sentence shown | 1.21 s | 1.15 s | -0.03 s [-0.11, 0.08] |
| Whole answer | 1.33 s | 1.40 s | +0.02 s [-0.10, 0.08] |
| Tokens in | 5,175 | 7,773 | **+2,603 [2,489, 2,657]** |
| Tokens out | 66 | 72 | +4 [-3, 11] |
| Words | 50 | 54 | 0 [-2, 4] |
| Passages given / works given / works cited | 4 / 3 / 1 | 8 / 4 / 1 | +4 / +2 / 0 |

Times count from the start of the answer step, without the first step and the search. One in 20 first texts took longer than 3.9 s in A and 4.6 s in B. B costs half as many input tokens again, and no request more.

**The judges.** They give the same verdict on 80 of 100 pairs and opposite ones on 1. Of the 20 pairs shown again with the sides swapped, each judge gave 16 the same verdict; the other 4 moved to or from "no real difference". **Neither ever stayed on the same side instead of the same answer,** and left and right win about equally often (41 to 38, 34 to 36). On supported or not they agree for 323 of 345 sentences. **They prefer the longer answer:** where their mean favours one side and the lengths differ, it wins 52 of 78, but this explains only a small part of the result, because B is hardly longer: adjusted for length the main measure is +0.14 [-0.01, 0.30], no longer clearly above 0.

**Limits**

- **The cut is today's.** Nothing here says how the coach writes from 22 pieces of 1,800 characters.
- **One answer for each question,** and the model does not write the same one twice. Part of the preference is that chance.
- **Both judges are Claude,** so they are not two independent opinions, and no person judged. The questions are the development part, which was also used to choose B.
- **Nothing is known about the user,** there is no conversation before the question, and the log is empty. Tool calls other than the search are not part of the stored first step.
- The stored search is handed over with [Google's value for a call its model did not make](https://aistudio.google.com/docs/thought-signatures?generate-content=true), the same in both arms.
- On the sheets of claims the number of passages can be seen. The judges were not told that it means anything.
- **One detail was settled after the answers were there and before any was judged:** a list of works that the model adds at the end is no claim, and only sentences that the user sees are checked.

**Run:** 204 requests to `gemini-3.5-flash-lite`, no embedding, no other model. Two were refused for overload, one in each arm, and sent again. No question had to be left out. The judging took 44 sessions.

**Seen by the way, not changed:** in two answers of A the heading of such a list stayed at the end ("Works:", "- Works used:"), because `cited-sources.ts` does not know these forms. One answer of B recited what is "not set" in the profile.

```sh
cd web
npx tsx lib/ai/eval/answers/run.ts report                       # from the stored answers and judgements, no key
npx tsx lib/ai/eval/answers/run.ts ask --max-requests 260       # asks only what is missing
npx tsx lib/ai/eval/answers/run.ts show --out <folder>          # the sheets; take --out reads the answers
```

## Round 4: source numbers only where the source says it

**Do fewer sentences name a work that does not say them when the coach's rule is stricter (B) than until now (A)?** In round 3 about a quarter of the sentences with a source number were not supported by the passage they name. Most were ordinary training advice that got a number because a passage was on the topic, or a result carried over from another exercise or comparison. The user sees no number, but sees that work under the answer. **[Not shown: the goal was not met](#the-two-trials), and the app has the old wording.** The test was stopped after its trials.

### The rule of round 4, written down before the first request

**What changes.** One line of the answer rules: when a sentence gets the number of a source ([`wordings.ts`](../web/lib/ai/eval/answers/wordings.ts) holds the old and every tried wording). Both arms get up to 24,000 characters and 12 passages. All else is as in round 3: the answer step of the app, the stored searches, only `gemini-3.5-flash-lite`, at most 12 requests a minute, and the same two judges with the same sheets. Their reasons are kept this time.

**Trying out.** At most two wordings, each on the first 40 questions of round 3. Their old answers are stored, so only the new ones are asked. Old and new answers stand mixed on the sheets of claims, and `claude-opus-5-6` alone reads them. The wording with the lower share of unsupported sentences goes on, if its answers still name a work for at least 9 of 10 questions that a given passage answers. These numbers choose the wording and prove nothing.

**Confirming.** Once, with the chosen wording, committed before: the 89 questions of the draw that were never asked, both arms. A question whose answer wants another search is left out; there is none to take its place.

**What counts.** All intervals are 95%, from drawing the questions again with replacement, so both answers to a question stay together.

- **Main measure:** of all sentences that name a source, the share that no given passage holds, as the mean of both judges, B against A. It counts every sentence once, so an answer that rightly names no source any more counts too. The mean over the questions where both answers name one is reported beside it.
- **Still citing:** the share of answers that name a work, for the questions where a given passage holds a direct answer (48 of the 89 by the labels).
- **Still as good:** the preferences of round 3.

The new wording **meets the goal** and stays when all three hold:

1. The interval of the main measure is below 0, and each judge alone finds a lower share.
2. Where a passage answers the question, answers that name a work become at most 10 points fewer.
3. The mean preference in all is not below -0.10, and no interval of "in all", "correct" or "useful and concise" is below 0.

**When any of them fails, the old wording goes back into the app,** also when the share is lower but not shown to be, and this document says what failed. No third wording is tried on these questions.

Reported besides, but not deciding: supported sentences for each answer, words, works listed, sentences held only by another passage, and times. With 89 questions only a fall of about 13 points is found 4 times in 5.

### The two trials

**The goal was not met, and the old wording stays in the app.** The rule above asked for the confirmation with the better of the two wordings. It was stopped after the trials, before any of the 89 questions was asked: neither wording did better than the old one, so the confirmation would most likely have failed, for 178 requests and about 42 sessions of judging. The 89 questions stay fresh for another idea. So this shows no effect of the two wordings; it does not prove that there is none.

December 27, 2026, 82 requests. **Neither wording lowered the share.** The first 40 questions of round 3, judged by Opus alone, the old answers mixed in each time:

| Wording | Sentences with a number | Unsupported | Share, against the old one | Held only by another passage | Works listed |
|---|---:|---:|---|---:|---:|
| Old | 74 | 14 | 19% | 5 and 4 | 67 |
| First: only when the passage itself says it, about the same exercise, people and comparison; none for general advice | 72 | 20 | 28%, +9 points [-1, 20] | 2 | 61 |
| Second: only the one or two sentences that take their point straight from a passage; own advice in other sentences | 62 | 13 | 21%, +2 points [-8, 12] | 2 | 56 |

- With every wording, all 25 questions that a given passage answers still got a work, and the answers stayed about as long (54, 58 and 60 words at the median).
- **The kind of error stayed the same.** The model takes a point from a passage and adds something of its own to the same sentence: "reputable" sources become "third-party-tested" ones, protein becomes "protein and fiber". It also gives a number to advice that no passage holds, such as that skipping breakfast does no harm.
- The old answers were judged twice, in different company, and got 14 of 74 both times.

**A check in code was looked at and left out.** On the 345 judged sentences of round 3, too few shared words with the passage (under 40%) finds 22 of the 93 unsupported sentences and takes the number from 15 supported ones. A figure that is not in the passage occurs in 6 sentences, 4 of them unsupported.

## Round 5: a source counts only with words of its passage

**Do fewer sentences name a work that does not say them when the model has to quote it (B), against a number alone (A)?** **[Not enough fewer: the goal was not met](#the-trials-of-round-5), and the app has the number alone.** In the version that was tried, the model writes `[2: "twice a week is enough"]`. The app takes the marker out as before, and lists the work only when a passage of it holds these words, apart from case, spaces, punctuation and kinds of quotation marks. The sentence always stays, and there is no extra model call.

### Why this form

| How others do it | What is taken from it |
|---|---|
| [GopherCite](https://arxiv.org/abs/2203.11147): the model writes its answer and a quote in one text, in a fixed form that code can read, so that the quote surely is verbatim. Whether it supports the claim is left to people | The form, and the same limit: words that are found do not prove the sentence |
| [Claude's citations](https://platform.claude.com/docs/en/build-with-claude/citations): the service reads the citations and takes the quoted text from the document itself | Code decides what is a valid source, not the model |
| [Claude's guide against made-up facts](https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/reduce-hallucinations): find a quote for each claim, and drop the claim when there is none | Here only the work is dropped, not the sentence |
| [Attribute First, then Generate](https://arxiv.org/abs/2403.17104): choose the words of the source first, then write the sentence from them | Kept for a second version: the quote stands before its sentence |
| [Cohere](https://docs.cohere.com/docs/rag-citations) offers citations inside the text or, more exact, after it; [Google's grounding](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/reference/rest/v1/GroundingMetadata) gives sources to parts of the text, for its own searches | Not used: the first needs its model, the second its search |

- **A number alone (`[2]`) counts for nothing.** It is taken out of the text, and the work is not listed. The same holds for a quote of fewer than three words and for words that only another work holds.
- **A work named by its complete title** still counts, as before.

### The rule of round 5, written down before the first request

**What is asked and judged** is as in [round 4](#the-rule-of-round-4-written-down-before-the-first-request): the answer step of the app, the stored searches, 24,000 characters and 12 passages in both arms, only `gemini-3.5-flash-lite`, at most 12 requests a minute and 280 in all. `claude-opus-5-6` and `claude-sonnet-5-6` read blind sheets in fresh sessions, and their reasons are kept. **A sentence counts as cited only when the app counts its work.** The sheets show both arms with plain numbers and no quotes, and a number that the app rejects is not on them.

**Trial.** At most two versions, each on the first 40 questions of round 3, whose old answers are stored. Both judges read the claims, old and new answers mixed.

**Going on to the confirmation** needs all three:

1. B's share of unsupported sentences, as the mean of both judges, is **at most half of A's**. In a simulation from round 3's answers (24% unsupported), a confirmation with 89 questions shows a fall of this size about 2 times in 3, and a fall by 40% only 1 time in 3.
2. Each judge alone finds a lower share in B.
3. At least 9 of 10 questions that a given passage answers still get a work in B.

A second version is tried only when the first one fails. If none meets all three, the test stops there and the app keeps what it has.

**Confirmation.** Once, on the 89 questions that were never asked, both arms, with the version chosen and committed before. A question whose answer wants another search is left out. The version stays in the app when it meets the three conditions of round 4: the 95% interval of the difference in the share is below 0 and each judge finds a lower one; where a passage answers the question, answers that list a work become at most 10 points fewer; and the answers are not judged worse. Otherwise the app keeps the old wording and the number alone. The mean over the questions where both answers name a work is reported beside it, and so are times and tokens.

### The trials of round 5

**The goal was not met, and the app stays as it was.** Neither version met the conditions for going on, so the confirmation was not asked, and the 89 questions stay fresh. December 27, 2026, 80 requests, none refused, and 8 sessions of judging.

| The first 40 questions of round 3 | Old: a number alone | First: the quote behind the sentence | Second: the quote before it |
|---|---:|---:|---:|
| Sentences that the app counts as cited | 74 | 57 | not judged |
| Unsupported, by Opus / Sonnet | 18 / 15 | 9 / 8 | not judged |
| Share, mean of both judges | 22% | 15% | not judged |
| Share, against the old one | | -7 points [-17, 1] | |
| Questions that a passage answers, with a work | 25 of 25 | 24 of 25 | **22 of 25** |
| Answers with a sentence that the quote broke, by reading them | | 0 | **12 of 40** |
| Tokens out, median | 74 | 91 | 78 |
| Time to the first text, median | 0.91 s | 1.13 s | 0.81 s |

- **First version: half as many unsupported sentences, but of fewer cited ones.** Its share is 0.67 of the old one, and the rule asked for 0.5. The sentence is already written when the model looks for the words, and often says more than they do: "low consumption of whole grains, fruits, nuts" stood behind a sentence on the fiber in fruit. The code cannot see that, because the words are really in the passage. It rejected few markers: 14 of 75, 6 of them numbers without words.
- Some of its quotes were only the title of the work. Without them the share would be 13%, still too high.
- **Second version, written down before it was asked:** the words first, then a sentence that says only that; a title does not count; no list of works at the end. The model wove the quote into its own sentence, so that taking it out left "However, may help achieve greater weight loss". It failed the third condition, 22 of 25, so no judge read it.
- **The first version costs** a median of 19 more tokens for each answer [2, 37]. The times differ by less than they vary from one run to the next: the median of the differences to the first text is +0.14 s [-0.12, 0.53]. In 2 of its 40 answers the user would have seen titles of works at the end, which the old wording never did there.
- No part of a marker was ever shown.

**What this says:** exact words prove that the model read the passage, not that its sentence follows from it. That is also the limit that GopherCite names. The fall in the first version may be real; 40 questions do not show it.

**The versions** are in the Git history: the first in commit `ee62e65`, the second in `343a902`. The check of the words is kept for the runner ([`quotes.ts`](../web/lib/ai/eval/answers/quotes.ts)), and `run.ts report --test trial-3` and `--test trial-4` print the numbers above.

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

**First finding:** the app's BM25 compares words exactly as they are written. Lower case and no punctuation alone give +0.090 nDCG@10 [0.070, 0.111] on the test part, and 0.207 against 0.265 on the development part. This is BM25 alone; beside the vectors, on our own questions, [nothing is left of it that can be shown](#a-settings).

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
python scripts/embed_experiment.py cut     --out <folder> --texts <texts> --manifest <manifest.csv> --with-test
python scripts/embed_experiment.py run     --out <nfcorpus folder> <folder> --model <path>/Qwen3-Embedding-0.6B --dims 1024 512 256
```

The first folder is what `nfcorpus.ts prepare` wrote. Each vector is made once, at full size, then cut and scaled again for the smaller sizes. The files hold 16-bit integers scaled to their largest value, as in the shipped index, not vectors of length 1: the runner divides by the length, and anything else that reads them has to do so too. When searches are added later, `cut` and the same `run` embed only those. `run.ts --index <folder>/<model>/dim-512 --embed <folder>/<model>/dim-512/query-vectors.json` scores one.

**The collection:** the 2,730 works of [`manifest.csv`](../rag/data/experiment/manifest.csv) give 35,135 passages: 4,064 for the 233 works of today, 7,458 for 500, 13,608 for 1,000. Today's passages stay word for word what they are, so that their judgements hold. Cut anew with the same splitter (`--fresh`) it would be 35,204.

Trial of the 0.6B on an RTX 5060 Laptop (8 GB) with 200 passages of the whole collection, 8 at a time: 14.6 passages a second, 1.8 GB of graphics memory, 85 ms for one query, no passage longer than 1,427 tokens. That is about 40 minutes for the whole collection. A long run on a warm laptop may be slower.

### The 4B in Google Colab

[`embed_4b.ipynb`](../rag/notebooks/embed_4b.ipynb) needs a T4 (16 GB) and no key. The notebook itself was not run: the runs so far used the same script and settings from the command line. It stays as the way without the CLI.

1. Here, after `cut`: `python scripts/embed_experiment.py pack --out <folder> --zip fitcore-embed.zip`. The zip (about 27 MB) holds the passages, the queries and the script. Make it after the last searches are stored, or their vectors are missing. The texts are not in git, so this is how they get there.
2. The owner uploads the zip to the top of their Google Drive, [opens the notebook in Colab](https://colab.research.google.com/github/G1lollipop/fitcore/blob/main/rag/notebooks/embed_4b.ipynb), chooses **Runtime > Run all** and allows access to Drive.
3. Parts are saved to Drive, so after a lost connection "Run all" goes on.
4. The browser downloads `fitcore-embed-4b.zip`. Here: `unpack --out <folder> --zip fitcore-embed-4b.zip`, then `join --model Qwen3-Embedding-4B --dims 2560 1024 512 256`.

## The size of the embedding model

How much does a larger embedding model give here, and what does it cost? Two open models of one family answer that. Only size and dimensions are compared; no embedding model is fine-tuned.

**[Qwen3-Embedding-4B](https://huggingface.co/Qwen/Qwen3-Embedding-4B) with the basic setup is the fixed reference line.** The question is how **the improved small system compares with it** ([the answer](#small-against-large-the-answer)). A better score does not mean that the small model has become as good as the large one, because the same improvements might help the 4B too. So the 4B is also shown with the longer text; the smaller cut was not embedded with it.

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

### Small against large: the answer

December 27, 2026. Today's 233 works, 196 development questions, 178 with evidence, all labels up to the sixth round. Vectors alone, unless a row says BM25. Each row of the 0.6B adds one step to the row above it. Paired 95% intervals; in **bold** they do not hold zero.

| Row | Read recall | Against the 4B, basic | Against the 4B, 24,000 | Read hit | Against the 4B, basic | Against the 4B, 24,000 | Answer read, of 196 | nDCG@10 |
|---|---:|---|---|---:|---|---|---:|---:|
| **4B, basic: the reference** | 0.242 | | | 0.775 | | | 108 | 0.448 |
| 4B, 24,000 characters | 0.406 | **+0.163 [0.141, 0.187]** | | 0.826 | **+0.051 [0.022, 0.084]** | | 108 | 0.448 |
| **0.6B, basic** | 0.202 | **-0.040 [-0.063, -0.020]** | | 0.702 | **-0.073 [-0.118, -0.028]** | | 97 | 0.349 |
| + 24,000 characters, 12 passages | 0.328 | **+0.086 [0.058, 0.111]** | **-0.078 [-0.110, -0.050]** | 0.753 | -0.022 [-0.062, 0.017] | **-0.073 [-0.118, -0.028]** | 103 | 0.349 |
| **+ the 1,800 cut** | 0.434 | **+0.192 [0.155, 0.228]** | +0.028 [-0.010, 0.066] | 0.826 | +0.051 [-0.006, 0.107] | 0.000 [-0.056, 0.056] | 110 | |
| + BM25, as in the app | 0.462 | **+0.220 [0.184, 0.257]** | **+0.057 [0.015, 0.099]** | 0.876 | **+0.101 [0.039, 0.163]** | +0.051 [-0.006, 0.107] | 112 | |
| + Qwen3 reranker | not measured | | | | | | | |
| Gemini, as in the app, 12,000 | 0.254 | +0.012 [-0.020, 0.046] | | 0.747 | -0.028 [-0.090, 0.034] | | 99 | 0.403 |
| Gemini, as in the app, 24,000 | 0.392 | **+0.150 [0.119, 0.182]** | -0.013 [-0.049, 0.023] | 0.837 | **+0.062 [0.006, 0.118]** | +0.011 [-0.045, 0.062] | 107 | 0.403 |

**Conclusion.** With the same longer text for both, the 0.6B stays behind the 4B; with the smaller cut as well, no gap is shown any more in what the coach reads. That is not proof that they are equal: a true gap of up to 0.010 in read recall and 0.056 in read hit still fits the intervals, and with only the labels from before the fifth round the small model is just behind (read recall -0.040 [-0.081, -0.000]). It is also not a result about the models alone, because the 4B was never given the smaller cut, which might help it too. **Tried since:** [it does](./rag-experiments-2.md#base-and-target-1). With the same 1,800 cut the 4B leads by +0.047 [0.027, 0.067] when both also use BM25, and by +0.083 [0.046, 0.119] with its vectors alone.

- **The text does not close the gap, the cut does.** Against the plain 4B at 12,000 characters the small model with 24,000 looks better, but the 4B gains 0.163 from the same text.
- **The order is not closed at all.** No step here changes the 0.6B's nDCG@10 on today's cut by an amount that can be shown: **-0.099 [-0.124, -0.075]** against the 4B, and still **-0.093 [-0.120, -0.065]** with BM25. For the 1,800 cut it is left out, because its first 10 pieces hold half the text.
- **BM25 is not a win over the 4B either.** With the strict labels its +0.057 is -0.005 [-0.051, 0.039]. Beside the 4B, BM25 at 24,000 characters shows no gain in read recall (-0.026 [-0.052, 0.000]) or read hit (+0.034 [0.000, 0.073]), with 113 answers read.
- **No difference in answers read is shown** between the improved small rows and the 4B: 110 and 112 against 108.
- **The reranker:** the stored scores are for candidates from Gemini's vectors. They cover 1,323 of the 1,960 first passages of the 0.6B and none of the 1,800 cut, so that row needs a graphics card.

**Fewer dimensions,** basic setup, against the 4B at 2,560:

| Row | Read recall | Read hit | nDCG@10 | Answer read | Not judged, of what is read |
|---|---|---|---|---:|---:|
| 4B, 1,024 | 0.242, 0.000 [-0.014, 0.016] | 0.764, -0.011 [-0.045, 0.017] | 0.431, **-0.017 [-0.030, -0.004]** | 105 | 1.4% |
| 4B, 512 | 0.228, -0.014 [-0.035, 0.006] | 0.730, -0.045 [-0.090, 0.000] | 0.405, **-0.043 [-0.063, -0.024]** | 102 | 6.1% |
| 4B, 256 | 0.210, **-0.032 [-0.053, -0.011]** | 0.713, **-0.062 [-0.112, -0.017]** | 0.364, **-0.085 [-0.108, -0.062]** | 98 | 13.8% |
| 0.6B, 512 | 0.198, **-0.045 [-0.067, -0.024]** | 0.663, **-0.112 [-0.163, -0.067]** | 0.334, **-0.114 [-0.139, -0.090]** | 93 | 4.0% |
| 0.6B, 256 | 0.175, **-0.067 [-0.095, -0.042]** | 0.624, **-0.152 [-0.213, -0.096]** | 0.300, **-0.148 [-0.176, -0.121]** | 88 | 14.4% |

What was not judged counts as wrong, so the rows with 4% or more look worse than they are. Among the first 10, which nDCG@10 uses, it is 7% to 22%.

**Cost:**

| | One query on a T4, median / 95% | Graphics memory | Vectors of today's works | Embeddings to make | Text for an answer, mean |
|---|---:|---:|---:|---:|---:|
| 4B, 2,560, basic | 70 / 77 ms | 7.7 GB | 20.8 MB | 4,064 | 10,955 characters |
| 4B, 2,560, 24,000 | 70 / 77 ms | 7.7 GB | 20.8 MB | 4,064 | 22,856 |
| 4B, 1,024 / 512 / 256 | 70 / 77 ms | 7.7 GB | 8.3 / 4.2 / 2.1 MB | 4,064 | 10,900 |
| 0.6B, 1,024, basic | 52 / 54 ms | 1.1 GB | 8.3 MB | 4,064 | 11,004 |
| 0.6B, 512 / 256 | 52 / 54 ms | 1.1 GB | 4.2 / 2.1 MB | 4,064 | 11,000 |
| 0.6B, 24,000 | 52 / 54 ms | 1.1 GB | 8.3 MB | 4,064 | 22,738 |
| 0.6B, 1,800 cut | 52 / 54 ms | 1.1 GB | 17.7 MB | 8,648 | 22,198 |
| Gemini, 768 | an API call, not measured | none | 6.2 MB | 4,064 | 10,986 / 23,023 |

So on a T4 the improved small system needs about a seventh of the graphics memory and three quarters of the time for a query. The smaller cut takes back most of what its shorter vectors save.

**For the app nothing changes.** It asks Gemini's API for its vectors, and neither model runs inside its function. No gap in what is read is shown between Gemini and the 4B at the same text, so this is no reason to host a model. What it supports is the order already planned: the longer text first, then the [1,800 cut under Gemini's vectors](#b-chunking).

**How it was run.** `run.ts` with `--weight 1`, and for 12,000 characters `--limit 12000 --k adaptive`, which was the default then; for 24,000 characters `--limit 24000 --k 12 --candidates 25`, so that all 12 passages come from the vectors, and for the 1,800 cut `--k 25 --candidates 50`, the same amount of text; its BM25 row has `--weight 0.5 --candidates 21`. Quotes cut in two count as in `cuts.ts`. After the sixth round of [labels](#labels) nothing that the ladder reads is unjudged, except 4 of the 1,819 passages of the 0.6B at 24,000. `run.ts` prints more unjudged pieces for the 1,800 cut, because it compares the words of a piece with the judged passages, while this count, as in `cuts.ts`, takes a piece as judged when the passages of today around it are.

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

Vectors alone (weight 1), today's 233 works, the 171 development questions with evidence. Measured before the third round of labels, so the values are a little higher than with today's, which are [above](#small-against-large-the-answer).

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

- **The improved small system against the 4B:** differences of about 5 points in nDCG@10 or read recall ([the result](#small-against-large-the-answer)).
- Smaller steps stay undecided, and then the cheaper setting is kept.
- The test part has 115 questions with evidence, so differences there have to be about 1.2 times as large.

### What is still to be judged

Not planned any more; the count stays as it was made.

New pairs of a question and a passage for the larger collection, for the 196 development questions and the first 10 of each search. Counted for the searches that have vectors: BM25 in both ways, the 0.6B, and the 4B where it is complete.

| Works | Passages | New pairs | New passages | With Gemini and the app's search too, and the 4B |
|---|---:|---:|---:|---:|
| 1,000 | 13,608 | 2,857 | 2,062 | about 3,400 |
| 2,730 (all) | 35,135 | 3,378, without the 4B | 2,817 | about 4,600 |

[Round 1](#b-what-a-larger-collection-would-add) has judged this for the 79 questions without an answer. The table was counted before that, so the 117 others are left.

The last column is an estimate: Gemini has no vectors for the new works, so it takes the overlap of the searches on today's works. The two sizes share some pairs, so both together are fewer than the sum. For comparison: the 5,130 pairs of this round took 30 runs of Sonnet, about 4 million tokens.

### Where it runs

On a free T4, because the graphics card of the owner's computer is in use: first in Google Colab, started with [Google's Colab CLI](https://github.com/googlecolab/google-colab-cli), and since December 27 at [Kaggle](https://www.kaggle.com/docs/notebooks), started with [its command line tool](https://github.com/Kaggle/kaggle-cli), when Colab had no free T4 to give. The data goes there as a private dataset, and the scripts are the same. The collection is final (`2652e1a`). With the 0.6B all 35,135 passages took 44 minutes, and the 4B needs about 3.2 hours. **Both models have now all passages and all 686 searches.** For the 4B only today's 233 works are joined to an index, which is all that the comparison needs. The rest stays in parts, because its first passages on the larger collection have no labels.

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

Use read recall and nDCG@10 to choose, and read hit as the check that nothing broke. The questions now are 327 in scope, 196 for development and 131 for the test. With evidence for 172 of the 196, that finds about 7 to 10 points in read hit on the development part. Smaller gains than that should be reported as undecided.

## Limits of this test

- Claude wrote the questions and the labels. Nobody with training in the field checked them, and no real user's question is in it.
- The labels fit the searches that were pooled. A search that finds other passages looks worse than it is; compare the "not judged" column before believing a loss.
- The quotes come from today's passages, so evidence that is split between two passages could hardly be labelled. "Split: 0" is therefore no finding. New chunkings have to be pooled and judged before they are compared.
- Recall is out of the evidence that the pool found, not of all there is.
- The searches were recorded once. The planner can write another query on another day, and with a filled profile.
- The collection may hold several works that say the same. Each quote counts, so read recall rewards reading the same finding twice.

## Requests used

Rounds 1 and 2 used none, round 3 used 204 to the model that answers, the trials of round 4 used 82, and those of round 5 used 80. Before them: 359 requests to the planner's model and 686 embeddings, all in the free tier, on December 26 and 27. The queries' vectors are stored; the runner uses none. After a change of questions, [`ask.ts`](../web/lib/ai/eval/retrieval/ask.ts) asks only for what is missing and can be stopped and started again.

## Practice this follows

The abstracts and summaries of the papers were read, not every paper in full.

- Pooling several searches, and its limits: [Zobel 1998](https://www.cs.cornell.edu/courses/cs574/2002fa/assignments.org/zobel-sigir98.pdf); pools are biased in large collections: [Buckley et al. 2007](https://link.springer.com/article/10.1007/s10791-007-9032-x).
- Reporting the share that was not judged: [Lin et al. 2020](https://arxiv.org/pdf/2010.06467).
- A long passage scored by its best window: [Dai and Callan 2019](https://arxiv.org/abs/1905.09217).
- Evidence as exact text, so that chunkings can be compared: [Chroma, evaluating chunking](https://research.trychroma.com/evaluating-chunking).
- Paired comparison and resampling: [Smucker et al. 2007](https://ciir-publications.cs.umass.edu/getpdf.php?id=744).
- The second test: Vera Boteva, Demian Gholipour, Artem Sokolov and Stefan Riezler, "A Full-Text Learning to Rank Dataset for Medical Information Retrieval", ECIR 2016, [PDF](http://www.cl.uni-heidelberg.de/~riezler/publications/papers/ECIR2016.pdf); given out by BEIR: [Thakur et al. 2021](https://arxiv.org/abs/2104.08663).
