# RAG experiments, second series: the protocol

Written December 28, 2026, **before any score of a new setting was seen** ([changes since, and one exception](#changes-before-the-first-run)). The first series is in [rag-results.md](./rag-results.md) and [rag-improvement.md](./rag-improvement.md).

**Question:** can a small, cheap system, tuned well, reach what a larger embedding model does?

**Design:** each part changes one thing of a fixed base. The winner of one part is not the start of the next. At the end the winners are put together and measured. Rerankers are left out. Everything runs offline; the live app and its 233 works do not change.

## Base and target

| | Base (small, plain) | Target (large) |
|---|---|---|
| Vectors | Qwen3-Embedding-0.6B, 1,024 dimensions, stored as 16-bit integers | Qwen3-Embedding-4B, 2,560 dimensions, stored the same way |
| Cut | Recursive, up to 1,800 characters, overlap 100, the text alone: 8,648 pieces | The same |
| Search | BM25 with the app's words and vectors, 21 pieces of each, joined by reciprocal rank, 0.5 each | The same |
| Query | The one the planner wrote | The same |
| Read | Up to 24,000 characters, whole pieces, best first | The same |

- 16-bit integers rank like the original numbers, so "full" below means them.
- 21 pieces of 1,275 characters are as much text as the app's 10 passages. A cut with another mean length gets as many as hold the same text.
- When a list ends before the limit is full, it goes on with the rest of the same search at twice the depth, for every setting and the base.
- The target is only a yardstick. Nothing is tuned on it. The stored results of the 4B and of Gemini on the 3,500 cut are shown beside it.

## The settings

### A. How to cut

All cuts hold exactly the same text. **Their mean length is set to the base's 1,275 characters** (within 3%), because length alone changes the result. The sizes below were chosen for that, from lengths only.

| Setting | How | Pieces | Mean | 5% / 50% / 95% / longest |
|---|---|---:|---:|---:|
| **Base** | Recursive 1,800, overlap 100 | 8,648 | 1,275 | 249 / 1,422 / 1,779 / 1,799 |
| Headings | The base's cut inside each section, up to 2,000 characters. Whole sections that follow each other share a piece while they fit | 8,519 | 1,285 | 152 / 1,415 / 1,962 / 2,000 |
| Paragraphs | Whole paragraphs, never cut. A group ends where it is nearest to 1,200 characters | 8,512 | 1,284 | 634 / 1,218 / 2,185 / 6,075 |
| Semantic | Sentences are grouped so that those in a piece are as alike as possible ([Chroma's cluster method](https://www.trychroma.com/research/evaluating-chunking)), up to 1,800 characters | 8,521 | 1,283 | 141 / 1,630 / 1,789 / 1,873 |
| Overlap 0 | Recursive 1,800, overlap 0 | 8,609 | 1,269 | 241 / 1,417 / 1,778 / 1,799 |
| Overlap 360 | Recursive 1,800, overlap 360 | 8,828 | 1,305 | 353 / 1,437 / 1,780 / 1,800 |

- **Headings** are plain lines in most works, so a finder guesses them. It is checked by eye on 20 works and its errors are counted ([result](#checks)).
- **Semantic:** likeness is the cosine of `all-MiniLM-L6-v2` vectors, less the mean of the work, plus 0.10. That last number sets the length. A small second model, because the 0.6B needs a graphics card for 56,000 sentences.
- **The two overlaps hardly change anything:** 68% and 74% of their pieces are the base's own, because the splitter only repeats whole sentences. They show how much a few moved borders matter.

### B. What a piece carries

The words are added before the piece **for the vector and for BM25 alike**. The model reads the piece alone, with the title of the work as in the app. So both sides read the same characters, and added words are never evidence.

| Setting | Added before the piece |
|---|---|
| Title and section | Title of the work, and the last heading at or before the start of the piece |
| Context | One or two sentences by the small model, which sees the title, the first 1,500 characters of the work, the section name, the last 600 characters before the piece, and the piece |

### C. Vectors

1,024, 512 and 256 dimensions, each in four forms: twelve settings with the base.

| Form | Bytes a piece at 1,024 | How |
|---|---:|---|
| Full | 2,048 | 16-bit integers |
| Int8 | 1,024 | Each vector scaled to its largest value |
| Binary | 128 | The sign of each value, for piece and query; ranked by equal signs |
| Binary, rescored | 128 in memory, 1,024 on disk | Four times as many candidates by binary, then sorted by the full query against int8 ([the usual recipe](https://huggingface.co/blog/embedding-quantization)) |

### D. Joining the two searches

| Setting | Values |
|---|---|
| One search | BM25 alone; vectors alone (42 pieces) |
| Reciprocal rank | Vectors 0.3 and 0.7 (the base is 0.5) |
| Scores | Cosine and BM25, each scaled from 0 to 1 over the candidates of both, vectors 0.3, 0.5 and 0.7 ([why it is worth a try](https://arxiv.org/abs/2210.11934)) |
| Stemmed BM25 | Lower case, no punctuation, none of Lucene's 33 English stop words, English Snowball stemmer: beside the vectors at 0.5, and alone |

**The base already is reciprocal rank fusion.** With 21 candidates, any weight above 0.57 puts all that the vectors found before all that only BM25 found. So 0.7 stands for every higher weight, and weighing scores is the setting that is really different.

### E. The question

The small model writes, from the user's question and the planner's query. Always the most likely words, so a second run gives the same.

| Setting | How |
|---|---|
| Several wordings | Three more queries. Each of the four runs the base's search; the four lists are joined by reciprocal rank, equal shares |
| HyDE | A made-up passage of about 100 words that answers the question. The vector search uses the mean of its vector and the query's; BM25 keeps the query |
| Second search | The three wordings are used only when the best cosine of the first search is below **0.565**. That is the lowest quarter of the development questions, read off without labels |

### F. What the model reads

| Setting | Values |
|---|---|
| Length | 8,000, 12,000, 16,000 characters |
| Neighbours | Each hit with the piece before and after it, in the order of the hits, up to 24,000 characters |
| Limit for a work | At most 3 pieces of one work. A piece that no longer fits under the 24,000 characters does not count |
| No near-duplicates | A piece is left out when half of its 8-word runs stand in what is read before it |

The order of the pieces does not change what is read, so it is tested with the answers in G4.

### The small model that writes

[Qwen3-1.7B](https://huggingface.co/Qwen/Qwen3-1.7B) (`70d244c`), without its thinking mode, 16-bit. Apache 2.0. **Why:** with the 0.6B it takes about 5 GB of graphics memory, less than the 7.7 GB of the 4B; a larger writer would give the saving back. It runs with the packages the vectors were made with. Newer models of 2 billion parameters exist and need other packages. So a loss in B or E holds for this writer, not for the idea.

## Measures

1. **Read recall** at 24,000 characters decides: the share of all known evidence that is in the text read.
2. **nDCG@10** is reported for the order. Not for A and not for neighbours, where ten places hold other amounts of text.
3. **Read hit** checks that nothing broke: is an answer among it?
4. **For A, B and C also the vectors alone,** because BM25 can hide a difference. They are compared with the base's vectors alone, at **8,000 characters**.
5. **One search alone (D)** is compared with the base at **8,000 characters** too. Only there both sides are judged equally. 24,000 stands beside it with the share not judged, and decides nothing.

The means are over the development questions in scope that have evidence in today's works: **178 of 196** with the labels from before this round. Each run prints the number. Differences are to the base, paired by question, with a 95% bootstrap interval (10,000 draws).

**Noise:** the base cut is embedded a second time. That shows only what arithmetic changes, which should be almost nothing. How much moved borders change is shown by overlap 0.

## Rules for deciding

- **Gain:** the interval of read recall lies above 0, and that of read hit does not lie below 0.
- **Not worse:** the lower end of the interval of read recall is above **−0.02**, and the interval of read hit does not lie below 0. In C this has to hold with BM25 at 24,000 characters and for the vectors alone at 8,000.
- **Anything else is "undecided"**, and the base's value stays.
- **Winner of a part:** the gain with the highest read recall. When the interval of its difference to a cheaper gain, paired by question, holds 0, the cheaper one. Without a gain, the cheapest setting that is not worse. Else the base, also when the cost is the same. If one search alone would win D, what it finds up to 24,000 characters is judged first, and it has to hold there too.

- **One word for C:** a gain needs a gain with BM25 and at least "not worse" for the vectors alone.
- **What is cheaper,** from cheap to dear:

| Part | Order |
|---|---|
| A | Base, overlap 0, overlap 360, paragraphs, headings, semantic: all need about as many vectors, so the work to cut counts |
| B | Base, title and section, context |
| C | Bytes in memory, then on disk |
| D | BM25 alone, stemmed alone, vectors alone, then the base and all other weights at the same cost, then stemmed beside the vectors |
| E | Base, second search, several wordings, HyDE: by how much the small model writes for a question |
| F | All that read 24,000 characters cost the same. The shorter texts are decided on their own |

`series2.ts run` applies these rules itself and saves the scores by question. `compare` does the same for G1 and G3.

**Why 0.02:** it is half of the smallest difference between two models that these questions can find (0.04), and a quarter of the gap between the two models on the old cut (0.078). It is also just wide enough to be shown: intervals between vector sizes were about ±0.015. Three such losses could add up to most of the gap, so the combination is measured against the base again.

**Many settings are tried,** 36 beside the base. By chance alone about one would show a gain. The test part decides, not this table.

**Public tests** are reported beside ours and decide nothing. If they disagree, ours counts.

| Test | For | Setup |
|---|---|---|
| [Chroma's chunking evaluation](https://github.com/brandonstarxel/chunking_evaluation), PubMed part: 16 works, 99 questions, evidence as exact places | A and B | The 0.6B, 6,000 characters read. Share of the evidence read, by characters. No titles, because they cannot be told from the text around them |
| [NFCorpus](./rag-improvement.md#a-second-test-nfcorpus), 323 test queries | C, D and E | nDCG@10 and recall@10, 100 candidates |

## Labels

- **One pool.** For each question, what every setting of A to F and the target read is put together, with BM25 and, for A to C, with the vectors alone.
- **Unit:** a piece that nobody read is judged as the passage of today (up to 3,500 characters) around it. So all cuts share one set of labels.
- **Depth:** every list with BM25, the base and the target to **24,000 characters**, where read recall decides. One search alone to **8,000**. At most **7,500** new pairs; above that nothing is judged before this protocol is changed.
- **Blind:** shuffled, without setting or score, by the rules of the fourth to sixth rounds. A second reader judges a tenth again.
- **Judged means read.** A piece counts as judged when its words were read, not because it holds a known quote.
- **Reported twice:** with all labels, and with only those from before this round, both on the questions that have evidence in both. All labels on all their questions decide. The share of what is read that nobody judged stands beside each result.

## G. Together

1. **Combination 1** takes the winner of each part. **Combination 2** takes the value with the highest read recall in every part, also where nothing is shown. When two are within 0.001, the cheaper. Both read 24,000 characters; a shorter text that is not worse is reported as a saving of its own. The better one is the one with the higher read recall. If the interval of their difference holds 0, the cheaper one. If they are the same, there is one.
   - Contexts and vectors have to be made again for a new cut, and new passages judged.
2. **Taking one part out:** each part of the better combination goes back to the base's value, one at a time. The loss is compared with the part's gain alone.
3. **The test part, once:** base, better combination and target on the 131 test questions, after what they read has been judged. Read recall first.
   - *Reaches the target:* not worse than it, by the margin above.
   - *No gap shown:* the interval holds 0, but goes below −0.02.
   - *Stays behind:* the interval lies below 0.
4. **Real answers, blind:** 100 test questions drawn by a hash, after G3. Four sets with one model: base, combination, target, and the combination with its pieces grouped by work in the order of the text. Judged: is the question answered, do the works support it, are the sources right, and does it say so when the works hold no answer? The exact rule is committed before the first answer.
5. **One chart:** read recall against cost.

## Costs reported for every setting

Vectors to make · index in memory and on disk · graphics memory · preparation, in minutes on a T4 · time for one search · calls of a small model for one question · tokens read (characters / 4.66)

## Rules that stay

- The 131 test questions stay closed until G3. The jobs for the graphics card get the development questions only.
- No Gemini before G4.
- Works, vectors and the data of the public tests stay outside git.

## What is ready

**The texts, the vectors and the labels are made and checked.** All of this was written before the first score.

### Checks

| Check | Result |
|---|---|
| **Evidence in every cut** | All 2,273 quotes of the development questions are found again in all six cuts and in today's passages. Only in two neighbouring pieces together: base 20, headings 15, paragraphs 11, semantic **65**, overlap 0 19, overlap 360 8 |
| **Heading finder,** 20 works read by eye (6 numbered, 10 plain, 2 with `##`, 2 from a PDF) | 438 found, **9 wrong**, about **11 missed**. 5 of the wrong ones are in one PDF; the other 4 (`Editor:`, `Received:`) have been fixed since |
| **Chroma's published recall,** five chunks, all-MiniLM-L6-v2 | All five texts, recursive 250 tokens: **78.2** (published 78.5); 200 tokens: **75.6** (75.7). PubMed alone, 250 tokens: 61.0 ± 46.2 (62.4 ± 45.3) |
| **The base** | Read hit 0.876 and, on NFCorpus, nDCG@10 0.2972, as the older scripts give them |
| **The small model,** 8 contexts and 24 questions on the processor | It keeps to the form: three wordings for each question. **One of the 8 contexts was wrong** (heat for a piece about cold), and most wordings stay close to the planner's query |

- **Chroma's data:** the code and the questions are MIT. The 16 PubMed works all say CC BY in their text; the report itself names no licence for the texts. So the data stays outside git and only numbers are published.
- **Captions of Chroma's report** stand *below* their tables. The table that seems to be PubMed's is another text's; its numbers are about 20 points higher.

### Pairs to judge

**7,448 pairs,** counted with the real vectors: 2,503 passages for 196 questions, on 40 sheets, and 745 pairs a second time, blind. Lists with BM25 are judged to 24,000 characters, one search alone to 8,000.

| Lists with BM25 | One search alone: 8,000 | 6,000 | 4,000 | Not judged |
|---|---:|---:|---:|---:|
| **24,000** | **7,448** | 7,273 | 7,192 | 6,559 |
| 20,000 | 6,344 | 6,084 | 5,978 | 5,217 |
| 16,000 | 5,490 | 5,116 | 4,910 | 4,058 |
| 12,000 | 5,007 | 4,464 | 4,121 | 3,094 |

Most of the pairs that no other setting finds come from the semantic cut (439), the neighbours (406) and 256 binary (244).

**Before the vectors were made** the depths were chosen from stand-ins: a new piece got the mean of the base's vectors it overlaps, the 4B its vectors of today's passages. Part E was counted on 24 questions with real wordings and adds 7 to 12%. The contexts are not in the table.

| Lists with BM25 | One search alone: 24,000 | 16,000 | 12,000 | 8,000 |
|---|---:|---:|---:|---:|
| **24,000** | 9,496 | 6,821 | 5,864 | **5,438** |
| 16,000 | 8,991 | 6,005 | 4,785 | 3,895 |
| 12,000 | 8,824 | 5,762 | 4,523 | 3,530 |
| 8,000 | 8,713 | 5,617 | 4,354 | 3,320 |

That made 6,000 to 6,800 pairs likely, with part E, a little for the contexts and up to 10% for real vectors. It was too low: real vectors differ more.

### The labels of this round

Written down on December 28, 2026, before the first score of this series. 40 readers (Sonnet, one sheet each) judged all 7,448 pairs; four others (Opus) read 745 of them again without seeing the first grades.

| Grade | Pairs | Share |
|---|---:|---:|
| 0, nothing | 7,053 | 94.7% |
| 1, it only helps | 366 | 4.9% |
| 2, an answer | 29 | 0.4% |

**5.3% hold evidence,** in earlier rounds about 10%. In today's works that makes 2,678 pieces of evidence, 674 of them answers; 181 questions have evidence, 3 more than before.

| Second reader against the first | Same grade | Kappa, evidence or none | Differences |
|---|---:|---:|---|
| First reading of all sheets | 97.9% | 0.767 (0.65 to 0.87) | 11 up, 5 down |
| **After two sheets were read again** | **98.1%** | **0.801** | 9 up, 5 down |
| Fifth round, for comparison | 97.5% | 0.84 | 1 up, 9 down |

- **Two sheets were read again,** by a rule from agreement alone: a first sheet in which the second reader found three or more pieces that the first had as 0. Those are sheets 36 (five) and 39 (three); no other has more than one. Two fresh readers (Opus) judged them in full, without the old grades, and their grades count.
- **They confirmed most of the old zeros.** Of the eight pieces only two became evidence, and both sheets together now hold 38 pieces, not 42. So most of the eight are doubtful cases, not skipped passages. The second readers' own grades are not in the labels.
- **Evidence is probably overlooked here and there.** The second readers saw evidence in 39 pairs, and the first readers have 30 of those. 26 of the 40 first readers listed only what they found and let a script write the zeros, so a pair they missed looks like a 0. The two new readers wrote every grade.
- **What that does to the result:** what nobody had read before comes mostly from the settings that differ most from the base. Overlooked evidence there makes the test a little harder for them, not easier.

### Jobs for the graphics card

| Job | What | Time on one T4 | Fits 8 GB |
|---|---|---:|---|
| `write` | 9,051 contexts, 519 times three wordings, 519 made-up answers, by Qwen3-1.7B | about 1.6 h (1 to 2.5) | Yes, about 4 GB |
| `small` | 8 folders of our works (6 cuts, among them the base again, and title and context), 7 of Chroma's, the wordings, by the 0.6B | about 1.3 h | Yes |
| `large` | The base cut by the 4B | about 0.5 h | **No,** 7.7 GB for the model alone |

**About 3.5 hours of one card,** or 2 hours of a session with two. The times of `small` and `large` come from the earlier runs (8 minutes for a cut, 28.5 for the 4B). That of `write` is worked out from them and is the least sure.

**What it took,** December 28, 2026:

| Part | Where | Time |
|---|---|---:|
| `write`, 8,048 texts | Colab, T4, until the free session ended | 1 h 50 min |
| `write`, the other 2,041 | RTX 5060 of a laptop, 8 GB | 38 min |
| `small`, 17 folders | The same laptop | 47 min, 5.7 for a cut |
| `large` | Kaggle, T4 | 29 min |

- **Two kinds of card:** the second run of the base, on the laptop, gives the stored vectors again: cosine at least 0.99999, and 99.6% of the same pieces among the first 21. The order within those 21 is exactly the same for 46% of the queries.
- **The texts of both cards look alike** on prompts of like length: 41 words in the median, 0.2 and 0.3% without an end.
- **Contexts:** none is empty, 0.5% have no end, 3 of 9,051 have a figure that is not in the prompt. 73% begin with "This part" or "The part". Of 22 read by eye 15 are right, 4 say little and 3 are partly wrong.
- **Wordings:** three for every question. 7.8% of those for our questions only repeat the question or the planner's query. A word of the prompt, such as "researcher", got into 4 of 588 for our questions and 43 of 969 for NFCorpus. Of 20 questions read by eye, 16 have three good ones and 4 have one poor one.

Every job saves after each batch or 256 pieces, stops cleanly and goes on with the same command. The runner was tried on the processor with a few pieces, without the 4B.

### How to run it

```bash
cd rag     # <s2>: a folder outside git; <texts>: the works
python -m scripts.cut_experiment --texts <texts> --out <s2> --sentences <all-MiniLM-L6-v2> --chroma <chunking_evaluation>
python -m scripts.write_experiment prepare --out <s2> --texts <texts> --chroma <chunking_evaluation> --nfcorpus <nfcorpus>
python -m scripts.chroma_check --chroma <chunking_evaluation> --model <all-MiniLM-L6-v2>
# On a graphics card. At home: --jobs write small --memory 0.6 --minutes 30
python scripts/series2_jobs.py --data <s2> --models <folder> --cards 2

cd ../web  # <base>: the stored index of the base
npx tsx lib/ai/eval/retrieval/series2.ts evidence --data <s2>
npx tsx lib/ai/eval/retrieval/series2.ts pool     --data <s2> --base <base> --todo <file>
npx tsx lib/ai/eval/retrieval/series2.ts run      --data <s2> --base <base>    # shows scores
npx tsx lib/ai/eval/retrieval/series2.ts compare  --data <s2> --scores <file,...> --names "one|other"
npx tsx lib/ai/eval/retrieval/series2.ts chroma   --data <s2>
npx tsx lib/ai/eval/retrieval/series2.ts nfcorpus --data <s2> --beir <nfcorpus> --base <its index>
```

`run --labels <file>` takes other labels, such as those from before the round; `--shared <file>` counts only the questions that have evidence there too. `embed_experiment.py cut` takes the development questions only, unless `--with-test` is given.

### Changes before the first run

Made on December 28, 2026, after the first commit of this protocol and before any label of this round.

- **How deep is judged,** changed twice, both times from counts only. First one depth for all lists, at most 5,130 pairs. Then 16,000 characters for the lists with BM25 and 8,000 for one search alone, because searches alone would have taken half of the reading. Now 24,000 and 8,000, at most 6,500 pairs: read recall at 24,000 decides, and what nobody read counts as nothing, so gains would have been held back.
- **One search alone is compared at 8,000 characters,** not at 24,000, because it is judged only that far.
- **After a review of the code,** before any score of this series:
  - A piece with a known quote no longer counts as judged when the rest of its passage was not read. In the count from stand-ins that adds 81 pairs (5,519 instead of 5,438 in the table above).
  - The rule for the winner is in code and tested on made-up scores. For that the order of costs and the one word for C had to be written down.
  - Vectors alone are compared with the base's vectors alone, here and on NFCorpus. The first version of the code compared them with the base with BM25.
  - The limit for a work and the near-duplicates count only what is read.
  - 178 questions are in the means, not 196.
- **At most 7,500 pairs, not 6,500.** The real vectors differ more than the stand-ins, so there are 7,448. All of them are judged and no setting or depth was left out. Decided from counts only, before any label or score.
- 36 settings, not 30: a wrong count. Lucene's list of stop words is named.
- **One score was seen:** vectors alone (D), printed by accident while the base was checked: read recall 0.444, -0.020 [-0.055, 0.014]. While the code was tried with stand-ins, one verdict got through as well: vectors alone (D) are at least "not worse" at 8,000 characters with the old labels. No setting or rule was changed because of either.
