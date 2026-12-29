# RAG experiments, second series: protocol and results

Written December 28, 2026, **before any score of a new setting was seen** ([changes since, and one exception](#changes-before-the-first-run)). **The series is finished.** Results: [A to F](#results-of-a-to-f), [the combinations, G1 and G2](#results-of-g1-and-g2), [the test questions, G3](#results-of-g3), and [the real answers, G4](#results-of-g4): the one gain is not confirmed on the test questions, and no difference in the answers is shown. The first series is in [rag-results.md](./rag-results.md) and [rag-improvement.md](./rag-improvement.md).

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

The order of the pieces does not change what is read, so it was to be tested with the answers in G4. [It is not](#how-g4-is-decided).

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

## Results of A to F

December 28, 2026. Development questions, 181 with evidence, all labels. The rules above were not changed after the first number, but one step was done late: the 103 pairs of [part D](#d-joining-the-two-searches). Everything else in this section stands as it was scored with the 7,448 labels. An independent review read it afterwards, and its corrections are in the text.

**Three plain answers:**

- **One gain in 36 settings: HyDE,** +0.026 in read recall. That is about half of the gap in read recall to the target, a third of the gap to the 4B without BM25, and little of the gap in read hit (0.011 of 0.061), all on the very questions it was picked with. It is not proven: NFCorpus does not show it, and among 36 settings a difference this large comes up by chance about one time in five.
- **One real saving: binary vectors, rescored.** They need 1.1 MB in memory, not 16.9, and are not worse. The int8 vectors of the second look (8.4 MB) stay on disk and are read for each search, so with 8,648 pieces this saves only 16 MB; it matters for larger collections. Int8 alone loses nothing that matters with half of the bytes.
- **Everything else keeps the base's value.** No other cut, nothing added to the pieces, no other weight and no other way of reading is better. Of the 36 settings 1 is a gain, 10 are not worse, 10 are undecided and 15 are worse. (Vectors alone are among the 10 that are not worse, but only at 8,000 characters.)

| Part | Winner by the rule | Why |
|---|---|---|
| A. Cut | Base | No gain, and the base is the cheapest |
| B. What a piece carries | Base | No gain |
| C. Vectors | **1,024, binary, rescored** | The cheapest that is not worse |
| D. Joining | Base | No gain. Vectors alone are cheaper and not worse at 8,000 characters, but undecided at 24,000 |
| E. The question | **HyDE** | The only gain |
| F. What is read | Base, 24,000 characters | No gain. Every shorter text loses answers, which is nearly true by construction |

### How to read the tables

- Each difference is to the base, by question, with its 95% interval. **Bold:** the interval does not hold 0.
- *Result* is the word of [the rules](#rules-for-deciding). "Undecided, but worse": read recall is shown to be lower, but the rule has no word for that. In part C the word is the worse one of the two rows, with BM25 and with the vectors alone; the table of [other labels](#does-it-hold-with-other-labels) has only the row with BM25. That is why 256 binary, rescored has two words.
- *Not judged:* the share of the pieces read that nobody has read before. 0% means that no evidence can hide in unread pieces.

### Base and target

| | Base | Target | Target less base |
|---|---|---|---|
| Read recall | 0.404 [0.365, 0.443] | 0.452 [0.414, 0.491] | **+0.048 [+0.029, +0.070]** |
| Read hit | 0.856 [0.807, 0.906] | 0.917 [0.878, 0.956] | **+0.061 [+0.028, +0.099]** |
| nDCG@10 | 0.269 [0.237, 0.302] | 0.319 [0.286, 0.352] | **+0.050 [+0.036, +0.064]** |
| Vectors to make, index | 8,648 of 1,024: 16.9 MB | 8,648 of 2,560: 42.2 MB | 2.5 times |
| Graphics memory of the model | 1.1 GB | 7.7 GB | 7 times |
| Preparation on a T4 | about 8 minutes | 29 minutes | 3.7 times |
| One search, without the vector of the question | 11.7 ms | 27.1 ms | |

**The gap to the target is 0.048 in read recall.** The target is not the best that the large model can do: **without BM25 the 4B reads more.** The target stays as the protocol set it, but this row belongs beside it. All of these on the same 181 questions, at 24,000 characters, with the labels of [607 more pairs](#how-g1-and-g2-are-decided), so that nothing they read is unjudged:

| | Read recall | Less the base | Read hit | Less the base |
|---|---|---|---|---|
| Base | 0.395 | | 0.851 | |
| Target: the 4B with BM25 | 0.442 | **+0.047 [+0.027, +0.067]** | 0.912 | **+0.061 [+0.028, +0.099]** |
| **The 4B, vectors alone** | **0.478** | **+0.083 [+0.046, +0.119]** | 0.901 | +0.050 [0.000, +0.099] |
| The 4B on today's 3,500 cut, vectors alone / with BM25 | 0.347 / 0.322 | not compared | 0.807 / 0.834 | |
| Gemini on today's 3,500 cut, with BM25 (the app's search) | 0.332 | not compared | 0.812 | |

- All values are a little lower than in the table above, because more evidence is known now. The gap is the same.
- Against the target the 4B alone reads +0.036 [+0.007, +0.065] more. Before the 607 pairs, 6.2% of what it read was unjudged and it stood at 0.483.
- The last two rows are the systems of the first series, searched as the app does it: 10 passages from each search, at most 12 read.

**The order of the commits:** the labels of A to F were committed at 16:39 and the results at 16:57, but both were pushed together. So that the labels came first can only be seen in the local times, not checked by others. The 103 labels of part D were committed at 17:04, scored from then to 17:09 and pushed at 17:16, so also after their score. From the 607 labels of G on, labels and rules are pushed before the scoring run.

### A. How to cut

**No cut is better.** The simple cut stays. Semantic cutting, the dearest, shows nothing, and on Chroma's test it is worse.

| Setting | Read recall, against the base | Read hit | Vectors alone, 8,000: read recall | Not judged | Work to cut | Result |
|---|---|---|---|---|---|---|
| Base | 0.404 | 0.856 | 0.208 | 0% | None |  |
| Overlap 0 | 0.405, +0.001 [−0.004, +0.006] | 0.845, −0.011 [−0.028, 0.000] | 0.207, −0.001 [−0.009, +0.007] | 0% | None | not worse |
| Overlap 360 | 0.402, −0.002 [−0.016, +0.014] | 0.862, +0.006 [−0.011, +0.028] | 0.210, +0.002 [−0.010, +0.017] | 0% | None | not worse |
| Paragraphs | 0.390, −0.014 [−0.034, +0.004] | 0.840, −0.017 [−0.050, +0.017] | 0.207, −0.001 [−0.017, +0.017] | 0% | None | undecided |
| Headings | 0.397, −0.007 [−0.028, +0.014] | 0.834, −0.022 [−0.061, +0.017] | 0.217, +0.009 [−0.002, +0.021] | 0% | A finder for headings, 2% wrong | undecided |
| Semantic | 0.392, −0.012 [−0.038, +0.013] | 0.845, −0.011 [−0.055, +0.033] | 0.205, −0.003 [−0.027, +0.018] | 0% | A second model over 56,000 sentences | undecided |

### B. What a piece carries

**Title and section change nothing that can be shown. Contexts make it worse,** with BM25 and without. This holds for contexts by a model of 1.7 billion parameters: of 22 read by eye only 15 were right, and most begin with the same words. We did not test whether the writer or the short view of the work is the reason: the writer saw only the first 1,500 characters of the work and the 600 before the piece. Chroma's test does not show the loss.

| Setting | Read recall, against the base | Read hit | nDCG@10 | Vectors alone, 8,000: read recall | Not judged | To prepare | Result |
|---|---|---|---|---|---|---|---|
| Base | 0.404 | 0.856 | 0.269 | 0.208 | 0% | None |  |
| Title and section | 0.410, +0.006 [−0.010, +0.022] | 0.845, −0.011 [−0.044, +0.022] | 0.267, −0.002 [−0.017, +0.013] | 0.212, +0.004 [−0.015, +0.022] | 0% | The finder for headings | not worse |
| Context | 0.369, **−0.035 [−0.065, −0.009]** | 0.834, −0.022 [−0.066, +0.022] | 0.243, **−0.026 [−0.040, −0.012]** | 0.181, **−0.027 [−0.049, −0.007]** | 0% | 8,648 texts by the 1.7B: about 1.9 h on a T4 | undecided, but worse |

### C. Vectors

**Keep all 1,024 numbers, but store them small.** Int8 is as good as full with BM25; with the vectors alone it reads 0.002 [0.000, 0.005] less at 24,000 characters. Binary with a second look at the int8 vectors is not worse and needs a sixteenth of the memory while it searches; the int8 vectors stay on disk. Binary without the second look is worse. Fewer dimensions: 512 is undecided, 256 loses answers.

| Setting | Read recall, against the base | Read hit | nDCG@10 | Vectors alone, 8,000: read recall | Not judged | MB in memory / on disk | Result |
|---|---|---|---|---|---|---|---|
| Base | 0.404 | 0.856 | 0.269 | 0.208 | 0% | 16.9 / 16.9 |  |
| 1,024, int8 | 0.404, 0.000 [0.000, 0.000] | 0.856, 0.000 [0.000, 0.000] | 0.269, 0.000 [0.000, 0.000] | 0.208, 0.000 [0.000, +0.001] | 0% | 8.4 / 8.4 | not worse |
| 1,024, binary, rescored | 0.401, −0.004 [−0.011, +0.002] | 0.856, 0.000 [0.000, 0.000] | 0.265, −0.004 [−0.009, 0.000] | 0.208, 0.000 [0.000, +0.001] | 0% | 1.1 / 8.4 | not worse |
| 1,024, binary | 0.382, **−0.022 [−0.035, −0.011]** | 0.862, +0.006 [−0.011, +0.028] | 0.250, **−0.018 [−0.031, −0.007]** | 0.191, **−0.017 [−0.031, −0.004]** | 0% | 1.1 / 1.1 | undecided, but worse |
| 512, full | 0.392, −0.012 [−0.028, +0.001] | 0.845, −0.011 [−0.033, +0.011] | 0.267, −0.002 [−0.011, +0.008] | 0.200, −0.008 [−0.025, +0.007] | 0% | 8.4 / 8.4 | undecided |
| 512, int8 | 0.393, −0.011 [−0.027, +0.002] | 0.845, −0.011 [−0.033, +0.011] | 0.267, −0.002 [−0.011, +0.007] | 0.202, −0.007 [−0.024, +0.008] | 0% | 4.2 / 4.2 | undecided |
| 512, binary, rescored | 0.391, −0.013 [−0.029, 0.000] | 0.851, −0.006 [−0.022, +0.011] | 0.261, −0.007 [−0.019, +0.003] | 0.201, −0.007 [−0.024, +0.007] | 0% | 0.5 / 4.2 | undecided |
| 512, binary | 0.364, **−0.040 [−0.061, −0.020]** | 0.834, −0.022 [−0.055, +0.011] | 0.227, **−0.042 [−0.058, −0.027]** | 0.159, **−0.049 [−0.074, −0.026]** | 0% | 0.5 / 0.5 | answers lost |
| 256, full | 0.385, **−0.019 [−0.037, −0.003]** | 0.823, **−0.033 [−0.066, −0.006]** | 0.256, −0.013 [−0.025, 0.000] | 0.187, **−0.021 [−0.040, −0.004]** | 0% | 4.2 / 4.2 | answers lost |
| 256, int8 | 0.386, **−0.018 [−0.036, −0.003]** | 0.823, **−0.033 [−0.066, −0.006]** | 0.256, **−0.013 [−0.025, −0.001]** | 0.187, **−0.021 [−0.039, −0.004]** | 0% | 2.1 / 2.1 | answers lost |
| 256, binary, rescored | 0.379, **−0.025 [−0.043, −0.008]** | 0.823, −0.033 [−0.066, 0.000] | 0.247, **−0.021 [−0.036, −0.007]** | 0.190, **−0.018 [−0.037, −0.001]** | 0% | 0.3 / 2.1 | answers lost |
| 256, binary | 0.347, **−0.057 [−0.081, −0.036]** | 0.790, **−0.066 [−0.110, −0.028]** | 0.212, **−0.057 [−0.076, −0.039]** | 0.133, **−0.075 [−0.101, −0.051]** | 0% | 0.3 / 0.3 | answers lost |

### D. Joining the two searches

**No weight is better than equal ranks.** Joining by scores puts the evidence further up (nDCG@10 +0.015 and +0.025), but the model reads the same share of it. Giving BM25 more weight is worse.

| Setting | Read recall, against the base | Read hit | nDCG@10 | Not judged | One search | Result |
|---|---|---|---|---|---|---|
| Base | 0.404 | 0.856 | 0.269 | 0% | 11.7 ms |  |
| Ranks, vectors 0.3 | 0.328, **−0.076 [−0.100, −0.053]** | 0.757, **−0.099 [−0.149, −0.050]** | 0.247, **−0.022 [−0.034, −0.011]** | 0% | 11.3 ms | answers lost |
| Ranks, vectors 0.7 | 0.403, −0.001 [−0.024, +0.021] | 0.845, −0.011 [−0.044, +0.022] | 0.274, +0.005 [−0.004, +0.014] | 0% | 11.2 ms | undecided |
| Scores, vectors 0.3 | 0.373, **−0.031 [−0.053, −0.011]** | 0.823, −0.033 [−0.072, +0.006] | 0.257, −0.011 [−0.026, +0.003] | 0% | 11.2 ms | undecided, but worse |
| Scores, vectors 0.5 | 0.407, +0.003 [−0.017, +0.021] | 0.856, 0.000 [−0.033, +0.033] | 0.283, **+0.015 [+0.003, +0.026]** | 0% | 11.3 ms | not worse |
| Scores, vectors 0.7 | 0.408, +0.004 [−0.021, +0.026] | 0.851, −0.006 [−0.044, +0.033] | 0.294, **+0.025 [+0.013, +0.038]** | 0% | 11.1 ms | undecided |
| Stemmed BM25 beside the vectors | 0.410, +0.006 [−0.022, +0.033] | 0.867, +0.011 [−0.033, +0.055] | 0.275, +0.006 [−0.010, +0.024] | 0% | 11.1 ms | undecided |

One search alone, compared at 8,000 characters:

| Setting | Read recall at 8,000 | Read hit at 8,000 | nDCG@10 | At 24,000, only shown | Not judged there | One search | Result |
|---|---|---|---|---|---|---|---|
| BM25 alone | 0.164, **−0.033 [−0.061, −0.005]** | 0.530, **−0.138 [−0.204, −0.077]** | 0.209, **−0.060 [−0.082, −0.037]** | 0.318, **−0.086 [−0.111, −0.064]** | 1.4% | 0.2 ms | answers lost |
| Stemmed BM25 alone | 0.186, −0.012 [−0.039, +0.016] | 0.602, −0.066 [−0.138, 0.000] | 0.235, **−0.033 [−0.059, −0.008]** | 0.343, **−0.061 [−0.095, −0.028]** | 9.2% | 0.3 ms | undecided |
| Vectors alone | 0.208, +0.010 [−0.005, +0.028] | 0.702, +0.033 [−0.017, +0.083] | 0.251, −0.017 [−0.036, +0.002] | 0.391, −0.013 [−0.045, +0.018] | 0%, after 103 more pairs | 11.0 ms | not worse here, undecided at 24,000 |

**Vectors alone would be cheaper and are not worse at 8,000 characters.** By the rule the rest up to 24,000 has to be judged before that can win. These are 103 pairs. They were first left out, a decision taken when the scores were known and against the protocol. They have been judged since: 3 of them hold evidence, all of grade 1. At 24,000 characters the result is −0.013 [−0.045, +0.018] in read recall and −0.044 [−0.088, 0.000] in read hit, with nothing left unjudged. That is "undecided", so the base keeps this part. No other winner changed.

### E. The question

**HyDE is the only gain.** Several wordings and the second search are not worse, but cost more than the base, so they do not count.

| Setting | Read recall, against the base | Read hit | nDCG@10 | Not judged | For one question | Result |
|---|---|---|---|---|---|---|
| Base | 0.404 | 0.856 | 0.269 | 0% | 11.7 ms |  |
| Second search | 0.405, +0.001 [−0.006, +0.010] | 0.840, −0.017 [−0.039, 0.000] | 0.262, −0.006 [−0.016, +0.003] | 0% | 28.8 ms; for a quarter of the questions 29 tokens written and 3 vectors | not worse |
| Several wordings | 0.414, +0.010 [−0.007, +0.029] | 0.845, −0.011 [−0.044, +0.022] | 0.268, 0.000 [−0.020, +0.020] | 0% | 46.2 ms, 29 tokens written, 3 vectors | not worse |
| HyDE | 0.430, **+0.026 [+0.008, +0.046]** | 0.867, +0.011 [−0.022, +0.044] | 0.284, **+0.015 [+0.004, +0.026]** | 0% | 11.4 ms, without the writing: about 125 tokens, 8.2 s on a laptop, and 1 vector | gain |

- **How firm is it?** 61 questions get better, 29 worse, 91 stay. One question with a single piece of evidence, found in this round, makes up a fifth of the gain. On the 178 questions that had evidence before, it is +0.021.
- **What it costs:** a small model of its own that writes about 125 tokens before each search. For one question alone that takes **8.2 s** (6.4 to 11.7) on the laptop's RTX 5060, the median of 20 development questions; the search itself takes 0.01 s. The writer needs about 4 GB of graphics memory on top of the 1.1 GB of the small embedding model, so about 5 GB against 7.7 GB for the 4B. HyDE uses up most of the memory that the small model saves.
- **By chance?** This caution holds for any single result of the 36, also for the loss with contexts. That one is firmer, because the vectors alone lose too.

### F. What the model reads

**Read all 24,000 characters, plain pieces, best first.** Every shorter text loses answers. That is nearly true by construction, because read recall cannot rise when less is read; the test only says how much is lost. Neighbours and a limit for each work are worse: they push out other hits. Leaving out near-duplicates changes nothing.

| Setting | Read recall, against the base | Read hit | nDCG@10 | Not judged | Read by the model | Result |
|---|---|---|---|---|---|---|
| Base | 0.404 | 0.856 | 0.269 | 0% | 5,136 tokens |  |
| 16,000 characters | 0.313, **−0.091 [−0.114, −0.072]** | 0.790, **−0.066 [−0.105, −0.033]** | 0.269, 0.000 [0.000, 0.000] | 0% | 3,422 tokens | answers lost |
| 12,000 characters | 0.267, **−0.137 [−0.161, −0.115]** | 0.740, **−0.116 [−0.166, −0.072]** | 0.269, 0.000 [0.000, 0.000] | 0% | 2,564 tokens | answers lost |
| 8,000 characters | 0.198, **−0.206 [−0.236, −0.178]** | 0.669, **−0.188 [−0.243, −0.133]** | 0.269, 0.000 [0.000, 0.000] | 0% | 1,706 tokens | answers lost |
| Neighbours | 0.309, **−0.095 [−0.125, −0.067]** | 0.768, **−0.088 [−0.144, −0.033]** | – | 0% | 5,145 tokens | answers lost |
| At most 3 of a work | 0.340, **−0.064 [−0.087, −0.043]** | 0.829, −0.028 [−0.061, 0.000] | 0.254, **−0.015 [−0.023, −0.008]** | 0% | 5,090 tokens | undecided, but worse |
| No near-duplicates | 0.403, −0.001 [−0.003, +0.001] | 0.856, 0.000 [0.000, 0.000] | 0.268, 0.000 [−0.003, +0.002] | 0% | 5,135 tokens | not worse |

### Does it hold with other labels?

**Yes. The winners are the same with every set of labels.**

| Labels | HyDE | 1,024 binary, rescored | the same, vectors alone at 8,000 |
|---|---|---|---|
| As decided | **+0.026 [+0.008, +0.046]** | −0.004 [−0.011, +0.002] | 0.000 [0.000, +0.001] |
| First grades of sheets 36 and 39 | **+0.026 [+0.008, +0.046]** | −0.004 [−0.011, +0.002] | 0.000 [0.000, +0.001] |
| The 16 differences by the second reader | **+0.026 [+0.008, +0.046]** | −0.003 [−0.011, +0.002] | 0.000 [0.000, +0.001] |
| Only the earlier labels, 178 questions | **+0.019 [+0.003, +0.035]** | −0.004 [−0.011, +0.001] | 0.000 [0.000, +0.001] |

- **First grades of sheets 36 and 39:** no verdict changes.
- **The 16 differences set to the second reader's grade:** two verdicts change from "not worse" to "undecided", paragraphs and title with the vectors alone. Neither decides anything.
- **Only the labels from before this round:** the losses get larger, because unread evidence counts as nothing. Scores 0.5 and overlap 360 become undecided; 512 binary with BM25 and the limit for a work become "answers lost". Paragraphs and title with the vectors alone become "undecided" here too.

All settings on the 178 questions with evidence in both sets, read recall against the base:

| Part | Setting | All labels | Only the earlier labels | Not judged there | Result there |
|---|---|---|---|---:|---|
| A | Overlap 0 | +0.001 [−0.004, +0.006] | 0.000 [−0.006, +0.005] | 3.1% | not worse |
| A | Overlap 360 | −0.008 [−0.019, +0.002] | −0.009 [−0.021, +0.001] | 5.1% | undecided |
| A | Paragraphs | −0.014 [−0.035, +0.004] | **−0.023 [−0.047, −0.001]** | 7.5% | undecided, but worse |
| A | Headings | −0.007 [−0.029, +0.013] | −0.019 [−0.044, +0.005] | 9.8% | undecided |
| A | Semantic | −0.012 [−0.039, +0.012] | **−0.031 [−0.060, −0.003]** | 29.9% | undecided, but worse |
| B | Title and section | +0.006 [−0.010, +0.022] | +0.003 [−0.015, +0.020] | 7.9% | not worse |
| B | Context | **−0.036 [−0.066, −0.009]** | **−0.048 [−0.080, −0.019]** | 10.2% | undecided, but worse |
| C | 1,024, int8 | 0.000 [0.000, 0.000] | 0.000 [0.000, 0.000] | 1.9% | not worse |
| C | 1,024, binary, rescored | −0.004 [−0.011, +0.001] | −0.004 [−0.011, +0.001] | 1.9% | not worse |
| C | 1,024, binary | **−0.023 [−0.035, −0.011]** | **−0.028 [−0.041, −0.016]** | 8.9% | undecided, but worse |
| C | 512, full | −0.012 [−0.028, +0.002] | **−0.016 [−0.033, −0.002]** | 5.0% | undecided, but worse |
| C | 512, int8 | −0.011 [−0.027, +0.002] | −0.015 [−0.032, 0.000] | 5.0% | undecided |
| C | 512, binary, rescored | −0.013 [−0.029, 0.000] | **−0.017 [−0.033, −0.003]** | 6.1% | undecided, but worse |
| C | 512, binary | **−0.040 [−0.062, −0.020]** | **−0.053 [−0.075, −0.034]** | 15.0% | answers lost |
| C | 256, full | **−0.019 [−0.037, −0.003]** | **−0.024 [−0.043, −0.008]** | 10.7% | answers lost |
| C | 256, int8 | **−0.019 [−0.037, −0.003]** | **−0.024 [−0.042, −0.007]** | 10.6% | answers lost |
| C | 256, binary, rescored | **−0.025 [−0.043, −0.008]** | **−0.033 [−0.052, −0.016]** | 12.5% | undecided, but worse |
| C | 256, binary | **−0.058 [−0.082, −0.036]** | **−0.075 [−0.100, −0.052]** | 23.8% | answers lost |
| D | Ranks, vectors 0.3 | **−0.077 [−0.101, −0.054]** | **−0.090 [−0.115, −0.066]** | 8.8% | answers lost |
| D | Ranks, vectors 0.7 | −0.001 [−0.025, +0.021] | −0.006 [−0.035, +0.020] | 2.6% | undecided |
| D | Scores, vectors 0.3 | **−0.031 [−0.054, −0.011]** | **−0.042 [−0.067, −0.019]** | 5.6% | undecided, but worse |
| D | Scores, vectors 0.5 | +0.003 [−0.017, +0.021] | −0.004 [−0.027, +0.017] | 4.6% | undecided |
| D | Scores, vectors 0.7 | +0.004 [−0.021, +0.027] | +0.001 [−0.027, +0.026] | 3.8% | undecided |
| D | Stemmed BM25 beside the vectors | +0.006 [−0.022, +0.034] | −0.006 [−0.040, +0.026] | 10.4% | undecided |
| E | Second search | +0.001 [−0.006, +0.010] | −0.001 [−0.009, +0.009] | 4.8% | not worse |
| E | Several wordings | +0.010 [−0.007, +0.029] | +0.005 [−0.013, +0.025] | 10.2% | not worse |
| E | HyDE | **+0.021 [+0.006, +0.037]** | **+0.019 [+0.003, +0.035]** | 4.9% | gain |
| F | 16,000 characters | **−0.093 [−0.115, −0.074]** | **−0.109 [−0.135, −0.085]** | 2.2% | answers lost |
| F | 12,000 characters | **−0.139 [−0.163, −0.118]** | **−0.161 [−0.188, −0.136]** | 1.9% | answers lost |
| F | 8,000 characters | **−0.210 [−0.239, −0.182]** | **−0.237 [−0.269, −0.207]** | 2.8% | answers lost |
| F | Neighbours | **−0.097 [−0.127, −0.068]** | **−0.122 [−0.155, −0.090]** | 13.7% | answers lost |
| F | At most 3 of a work | **−0.065 [−0.089, −0.043]** | **−0.076 [−0.101, −0.053]** | 9.7% | answers lost |
| F | No near-duplicates | −0.001 [−0.003, +0.001] | −0.001 [−0.003, +0.001] | 2.1% | not worse |
|  | Target | **+0.049 [+0.029, +0.071]** | **+0.041 [+0.021, +0.063]** | 6.9% | gain |

### The public tests

They decide nothing. **NFCorpus agrees on the saving in part C, not on HyDE.** Chroma's part tests only the cuts and what a piece carries.

Chroma's PubMed part, 99 questions, share of the evidence read:

| Setting | With BM25 | Vectors alone |
|---|---|---|
| Base | 0.806 | 0.752 |
| Overlap 0 | 0.816, +0.010 [−0.001, +0.030] | 0.752, 0.000 [−0.030, +0.030] |
| Overlap 360 | 0.820, +0.014 [−0.021, +0.053] | 0.793, +0.041 [−0.008, +0.096] |
| Paragraphs | 0.827, +0.021 [−0.047, +0.089] | 0.814, **+0.062 [+0.003, +0.126]** |
| Headings | 0.787, −0.019 [−0.064, +0.022] | 0.761, +0.009 [−0.039, +0.058] |
| Semantic | 0.744, **−0.062 [−0.119, −0.007]** | 0.721, −0.031 [−0.116, +0.053] |
| Title and section | 0.786, −0.020 [−0.051, 0.000] | 0.739, −0.013 [−0.058, +0.030] |
| Context | 0.783, −0.023 [−0.093, +0.045] | 0.717, −0.035 [−0.126, +0.054] |

NFCorpus, 323 questions:

| Setting | nDCG@10, against the base |
|---|---|
| Base | 0.297 |
| 1,024, int8 | 0.297, 0.000 [−0.001, +0.002] |
| 1,024, binary, rescored | 0.297, 0.000 [−0.001, +0.002] |
| 1,024, binary | 0.285, **−0.012 [−0.019, −0.005]** |
| 512, int8 | 0.296, −0.001 [−0.007, +0.005] |
| 512, binary, rescored | 0.296, −0.001 [−0.007, +0.005] |
| 256, int8 | 0.290, −0.007 [−0.016, +0.001] |
| 256, binary, rescored | 0.289, −0.008 [−0.017, 0.000] |
| Ranks, vectors 0.3 | 0.271, **−0.027 [−0.034, −0.019]** |
| Ranks, vectors 0.7 | 0.321, **+0.024 [+0.015, +0.033]** |
| Scores, vectors 0.3 | 0.280, **−0.017 [−0.027, −0.006]** |
| Scores, vectors 0.5 | 0.304, +0.007 [−0.002, +0.017] |
| Scores, vectors 0.7 | 0.347, **+0.050 [+0.038, +0.062]** |
| Stemmed BM25 beside the vectors | 0.355, **+0.058 [+0.042, +0.074]** |
| BM25 alone | 0.214, **−0.083 [−0.101, −0.066]** |
| Stemmed BM25 alone | 0.325, **+0.028 [+0.007, +0.050]** |
| Vectors alone | 0.367, **+0.070 [+0.051, +0.089]** |
| Second search | 0.292, −0.005 [−0.015, +0.002] |
| Several wordings | 0.327, **+0.030 [+0.015, +0.045]** |
| HyDE | 0.293, −0.004 [−0.011, +0.003] |

Left out of this table are the rows with 512 and 256 full, with 512 and 256 binary, and all small vectors searched alone. One of them says more than the table: with the vectors alone 512 is worse here, −0.014 [−0.021, −0.008]. By its interval HyDE gains 0.003 at most here, against 0.015 on our questions.

- **On NFCorpus BM25 is the weak half:** the more the vectors count, the better, and stemming helps a lot. On our questions neither is shown. A possible reason: our planner already writes its queries in the words of the works.
- **Paragraphs** are better on Chroma's test with the vectors alone, one of 14 comparisons there. Ours does not show it.

### What goes into G

- **Combination 1,** the winners: the base with binary vectors, rescored, and HyDE.
- **Combination 2,** the highest read recall in each part: overlap 0 (+0.0012, just above the limit of 0.001), title and section, int8, stemmed BM25 beside the vectors, HyDE.

## G. Together

1. **Combination 1** takes the winner of each part. **Combination 2** takes the value with the highest read recall in every part, also where nothing is shown. When two are within 0.001, the cheaper. Both read 24,000 characters; a shorter text that is not worse is reported as a saving of its own. The better one is the one with the higher read recall. If the interval of their difference holds 0, the cheaper one. If they are the same, there is one.
   - Contexts and vectors have to be made again for a new cut, and new passages judged.
2. **Taking one part out:** each part of the better combination goes back to the base's value, one at a time. The loss is compared with the part's gain alone.
3. **The test part, once:** base, combination 1 and target on the 131 test questions, after what they read has been judged. [How it is decided](#how-g3-is-decided).
4. **Real answers, blind:** 100 test questions drawn by a hash, after G3. Four sets with one model: base, combination, target, and the combination with its pieces grouped by work in the order of the text. Judged: is the question answered, do the works support it, are the sources right, and does it say so when the works hold no answer? The exact rule is committed before the first answer. **[The rule](#how-g4-is-decided) has two sets, the base and the target.**
5. **One chart:** read recall against cost.

### How G1 and G2 are decided

Written down on December 28, 2026, after the results of A to F and before any label or score of G.

**First D is finished.** The 103 pairs that only "vectors alone" reads between 8,000 and 24,000 characters are judged, as the rule asks. Then A to F are scored again with these labels, and that run names the winners.

- Vectors alone win D when they are not worse than the base at 8,000 **and** at 24,000 characters, because they are cheaper. If they win, combination 1 searches with the vectors alone, 42 pieces.
- The new labels can also move another part. The new run counts then.
- **Read since, before the new run:** the 103 pairs hold 3 pieces of evidence, all of grade 1. A second reader read 11 of them and agrees on all, but all 11 are 0.

- **The outcome:** at 24,000 characters vectors alone have −0.013 [−0.045, +0.018], with nothing left unjudged. That is "undecided", so the base keeps D. No other winner and no highest value moved.

**The two combinations:**

| Part | Combination 1: the winners | Combination 2: the highest read recall |
|---|---|---|
| A. Cut | Base | Overlap 0 |
| B. Carries | Nothing | Title and section |
| C. Vectors | 1,024, binary, rescored | 1,024, int8 (full has the same, int8 is cheaper) |
| D. Joining | BM25 and vectors, equal ranks | The same with stemmed BM25 |
| E. Question | HyDE | HyDE |
| F. Read | 24,000 characters, plain pieces | The same |

How the parts fit together: the vector of HyDE is made first and is then searched in the small form. The words of title and section are in the vector and in BM25; the stemmer gets them too. Each search puts 21 pieces forward.

**Labels:** what both combinations read up to 24,000 characters, and what each reads with one part taken out. The same rules for the readers, and a second reader for a tenth. A sheet with three or more misses is read again in full by a fresh reader, before any score. This time every grade, also each 0, is written by the reader and not by a script.

- **607 pairs:** 340 for the combinations and their parts, and 272 that the 4B reads without BM25 between 8,000 and 24,000 characters; 5 are in both. The second group decides nothing. It makes the row of the 4B without BM25 fair, which stands beside the target wherever the gap is named. The target itself stays as it was set.
- **Judged on December 28, before any score of G:** 76 of the 607 pairs hold evidence, 8 of them an answer. That is 12.5%, against 5.3% in the round before. In today's works 2,765 pieces of evidence are known now, 682 of them answers, for the same 181 questions.
- **The readers:** eight (Sonnet) read a sheet each, a ninth (Opus) read 63 pairs again without seeing the grades. 61 of 63 grades are the same (kappa 0.84), one is higher and one lower. No sheet has three misses, so none was read again.
- **Who wrote the grades:** the readers wrote each one themselves, also the zeros, and no script filled any in. The rule named one tool for that. In four of the eight sheets the reader typed a part of the lines into a shell command instead, 153 of the 607. Every reader had the whole sheet before its eyes.

**G1, the better one:** the higher read recall; when the interval of their difference holds 0, the cheaper one. That is combination 1: no headings to find, no stemmer, an eighth of the memory.

**G2, one part out at a time:** each part goes back to the base's value while the others stay. Reported are its loss and what it gains alone. The parts of the better combination are what counts; those of the other are shown beside them.

- **Do the parts add up?** By question: the gain of the combination, less the sum of what its parts gain alone. If the 95% interval holds 0, no difference to the sum is shown. Below 0 they get in each other's way.
- **G2 changes nothing.** A part that turns out useless is named, but the combination goes into G3 as it is. Otherwise it would be tuned a second time on the same questions.

**The gap to the target** is read off with the words of G3, but on the questions the parts were picked with. So it looks better than it is; only G3 decides.

- **Found with the first score of G:** the words of G3 were then written for read recall only. The code that gives the word was committed before any label, and it also says "stays behind" when read hit is shown to be lower, as in the other rules. The word of the code counts, because it is the stricter one. The [plan for G3](#how-g3-is-decided) now says so itself.

**With other labels:** the same as for A to F: only the labels from before this series, and the grades of the second readers where they differ.

### How G3 is decided

Written on December 28, 2026, after G1 and G2 and an independent check of them, and before any test question was opened. The code was pushed with this plan.

**Five rows on the 131 test questions in scope,** each to 24,000 characters: the base, combination 1 and the target; beside them the 4B and the 0.6B with their vectors alone. The last two decide nothing. They are there because on the development questions the 4B reads more without BM25 than the target does.

**Which evidence counts**

- **What the three rows bring up decides:** a quote counts when it stands in a passage that was read because of the base, combination 1 or the target. The readers do not see which row a passage comes from.
- **The version with the evidence of all five rows stands beside it** and decides nothing. The two extra rows are shown only there, because in the first version what they alone find would not count.
- **Test values are never set beside development values.** The evidence of the development questions comes from many rounds and more than 40 settings, that of the test questions only from these rows. So every value and every gap is larger on the test questions. Scored in the same way, the development questions would have given:

| Evidence from | Questions | Base | Combination 1 | Target | Combination 1 less the base | Less the target |
|---|---:|---:|---:|---:|---|---|
| All labels | 181 | 0.395 | 0.421 | 0.442 | +0.025 [+0.008, +0.045] | −0.021 [−0.046, +0.003] |
| **The three rows** | 174 | 0.620 | 0.659 | 0.697 | +0.039 [+0.014, +0.065] | −0.039 [−0.074, −0.004] |
| All five rows | 177 | 0.532 | 0.565 | 0.597 | +0.033 [+0.011, +0.056] | −0.032 [−0.065, −0.001] |

- **The margin stays 0.02.** On that scale it is stricter: about what 0.013 is with all labels.

**The answers, in this order**

1. **Combination 1 against the base,** by the [same rule](#rules-for-deciding) as A to F: *gain*, *not worse*, *undecided* or *answers lost*. Only a gain confirms what HyDE did on the development questions. With every other word the conclusion is **"not confirmed"**, also when it is "not worse".
2. **Combination 1 against the target:**
   - *Reaches the target:* the lower end of the interval of read recall is above −0.02, and read hit is not shown to be lower.
   - *Stays behind:* read hit is shown to be lower; or read recall is, and it is not within the margin.
   - *No gap shown:* everything else.

**What it can show.** About 116 questions will have evidence. Drawn again and again from the development questions, with the evidence of the three rows, they give:

| If in truth combination 1 | Reaches the target | No gap shown | Stays behind |
|---|---:|---:|---:|
| is behind the target as here | 0% | 39% | 60% |
| is exactly as good as the target | 18% | 79% | 3% |

| If in truth the gain over the base | Gain | Not worse | Undecided | Answers lost |
|---|---:|---:|---:|---:|
| is as large as here | 70% | 27% | 3% | 1% |
| is half as large | 22% | 49% | 27% | 2% |
| is nothing | 2% | 21% | 74% | 3% |

- **"No gap shown" would prove very little:** it comes in 4 of 10 cases even when the gap is as large as here.
- **"Reaches the target" is unlikely** even for a system that is just as good.
- **"Not confirmed" would not prove that HyDE does nothing.** It comes in 3 of 10 cases when the gain is as large as here. A gain that is found is worth more: without a true one it comes in 2 of 100.
- With the other two scales the numbers differ by up to 20 points, and the order stays the same.

**What the public pages say then.** The words "not proven yet" stood at one place each until then in the [README](../README.md), on the [results page](./rag-results.md), in the [project overview](./project-overview.md#61-search-experiments-on-a-test-set-of-its-own) and [below](#results-of-g1-and-g2). They were to be replaced there, whatever came out, by "**confirmed on the test questions**" or "**not confirmed on the test questions**", with the difference and its interval.

**The reading,** as in G1:

- About **5,200 pairs:** 3,750 for the three rows and 1,420 more for the other two, counted on the development questions as if they had no label. The real number is counted without a score. Above 6,500 nothing is written and the plan is changed first.
- One fresh reader (Sonnet) for each sheet, by the rules of the earlier rounds. A tenth of the pairs is read again by others (Opus) who do not see the grades.
- **A sheet is read again** in full by a fresh reader (Opus) when the second reader found three or more pieces in it that the first had as 0. Then those grades count. This is settled before any score. Other grades of the second readers are not taken over.
- The reader writes every grade, also each 0. No script fills one in.
- **The labels are pushed before the first score.** `final.ts score` refuses to run while one pair is unread.

**The texts and vectors of the questions** are [made at home](#the-vectors-for-the-test-questions) by one script:

- One card (RTX 5060), one text at a time, no sampling. **The first text for HyDE counts;** none is made twice. Its hash is kept.
- A question without a stored query is searched as it was typed, as in every run before.
- The development searches are embedded again in the same run. If one of them has a cosine below 0.999 to its stored vector, nothing is scored.

**The record** is in [the rules for the test part](./rag-improvement.md#rules-for-the-test-part): the hash of the labels is pushed with them, because a unit test asks for it, and the date and the result follow after the score. After that the combination is not changed.

**Tried from start to end** on all 196 development questions, December 28, 2026: new texts, new vectors, an empty label file, 7,757 pairs on 40 sheets and 5 for the second readers, the labels taken from the answers, the final words. In place of readers a script filled the answers from the labels known already, so this tested the code and not the reading.

- It gives the values of the table above to within 0.002, and the same two words.
- 26 of the 196 texts for HyDE are not word for word those written in batches before. So the way of writing is fixed now, though no word depends on it here.
- An outside check had worked out the rows of that table before with code of its own; `final.ts` gives the same numbers.

**Kept closed:** `final.ts` and `final_queries.py` use the development questions unless both `--part test` and `--open-test` are given. When this was tried, the first version loaded the file of the test questions into memory before it refused, because the folder was the wrong one. It printed the refusal and saved nothing. It now refuses before it reads the file.

### How G4 is decided

Written on December 28, 2026, after the results of G3 and before the first answer. The code and the lists were pushed with this rule.

**Question:** in G3 the 4B reads more evidence than the 0.6B (+0.052). Does a user get a better answer from it?

**Changed since the plan: two sets instead of four.** Only the base (**A**, the 0.6B) and the target (**B**, the 4B), both with BM25. Combination 1 is left out because G3 did not confirm its gain. "Grouped by work" was a version of the combination, so it is left out too; the order of the pieces stays untested.

**What is asked**

- **100 of the 131 test questions in scope.** One is not in the draw: the planner wrote no search for it, so the coach would answer without any works, the same in both sets. The other 130 are put in the order of the SHA-256 of `G4 <id>`, and the first 100 are asked.
- **Questions with no known evidence stay in:** 12 of the 100. They show whether an answer says that the works do not hold one.
- **One answer for each question and set,** 200 in all, from `gemini-3.5-flash-lite`, by the app's own answer step (`runAgent`) with its prompt, guards and time limits, for a user of whom nothing is known. The two sets take turns in going first.
- **The lists are those that G3 scored,** up to 24,000 characters in pieces of up to 1,800 ([`models-lists.json`](../web/lib/ai/eval/answers/models-lists.json)). Made again, they give the scores of G3 for all 114 questions that have both.
- **One thing differs from the app, in both sets alike:** the app gives at most 12 passages, set for passages of about 2,700 characters. These lists hold 22 (A) and 19 (B) pieces on average, so that limit is lifted. 24,000 characters stay the limit.
- **The same list in both sets** would be asked once and count as no difference. There is no such question among the 130.

**When an answer does not count**

- **Broken** means only: no text, not finished (the model's own end mark is missing), or not an answer in form (a tool call or JSON). What it says does not matter. The app itself asks once more after an empty reply and lets a reply that was cut off go on; that belongs to the answer, and its requests are counted.
- A refused request and a broken answer are asked again, after the others. After 3 failures in one set the next question of the draw takes the place of this one, in both sets.
- When the model wants another search, there is no stored result for it. The next question takes its place too, as in the earlier comparison. All of this is reported by set.
- **At most 230 requests in all,** at most 10 a minute. The first refusal for quota stops the run.

**How it is judged.** As in the [earlier comparison of 100 pairs](./rag-improvement.md#round-3-real-answers-with-twice-the-text): `claude-opus-5-6` and `claude-sonnet-5-6`, a fresh session for each sheet, without the sets, scores or each other's work, with the same questions and scale ([`sheets.ts`](../web/lib/ai/eval/answers/sheets.ts)). The sides are fixed by the code, half of the pairs with A on the left, and 20 pairs come again with the sides swapped.

1. **Pairs,** both judges: which answer serves the person better, in all, and for answering, being correct and being useful. The sheet shows the pieces of both sets, each once, in the order of the works and their text.
   - **New: one line more.** Do the pieces hold an answer? If not, which of the two says so?
2. **Sources,** each answer alone with its own pieces: does the work with that number say the sentence, does only another one, or none? Opus reads all answers. Sonnet reads those of the first 40 questions, only to see how far the two agree: last time they did for 323 of 345 sentences.

**Changed on December 28, 2026, before any judging.** Because Claude hit its weekly usage limit (resetting December 29, 2026 at 17:00 UTC), the owner directed replacing Claude with `grok-4.7` to run G4 blind judging tonight without delay. `grok-4.7` reads all 12 pair sheets (120 pairs = 100 + 20 swapped repeats) and all 15 claim sheets (176 cited answers) in fresh blind sessions. Because it is a single judge from a different model family than the earlier Claude-judged answer comparison, absolute numbers and cross-judge agreement are not directly equivalent to the earlier two-judge Claude round.

**Judgements taken on December 28, 2026, before any score.** `take --judge grok-4.7` read 120 pairs and 176 cited answers. SHA-256 of the 27 `.grok.txt` files concatenated in order `pairs-01`..`12` then `claims-01`..`15`: `753a4c775582f73426a46f79606ac6869c33c4670835701693a861628becf4b1`. SHA-256 of [`models-judgements.json`](../web/lib/ai/eval/answers/models-judgements.json): `0c76a007e985a74cbed9b2cb9d71a5edff79f54c3f68b22bad8c14e13605318a`.

**What decides: one measure.** The overall verdict, +1 for B, −1 for A, 0 for no real difference, as the mean of both judges for each question, with a 95% interval from drawing the 100 questions again.

| Interval | Wording |
|---|---|
| All above 0 | The answers with the large model are **shown better** |
| Holds 0 | **No difference shown.** That is not "equal", and will not be called so |
| All below 0 | The answers with the large model are **shown worse** |

**What it can find.** In the earlier comparison the verdicts spread by 0.81, which gives an interval of about ±0.16. A real difference of **0.23** is then found 4 times in 5, one of 0.16 about every second time, and smaller ones mostly not.

**What to expect, counted from the labels of G3 before any answer.** The two sets share 15 pieces of about 20. Of the 100 questions the large model reads more of the evidence for 37, the small one for 23, both the same share for 28, and 12 have none. **A direct answer is read by both for 55, by neither for 44, and by only one of them for 1** (the large model). So the answers can differ mostly in detail, and "no difference shown" is the likely outcome even if the large model helps a little.

**One check for length:** the main measure where both answers have the same number of words, from a line through the verdicts and the logarithm of the ratio of their words. This is how +0.14 was found last time.

**Everything else is secondary** and decides nothing: each judge alone, the three other verdicts, who says that there is no answer, wrong and unsupported sources, the four groups of questions above, tokens, times, and how steady the judges are.

**Nothing in the app depends on it.** The two comparisons can stand side by side, but they had other questions and pieces.

### The labels of G3, before its first score

Written on December 28, 2026, and pushed with the labels. No score of the test questions had been seen.

- **The texts for HyDE:** 131, one for each question, none made twice. SHA-256 of their file: `7b5736cd9372e91fb881d11d731c16f40fe303776c6fff852db5b04a3f9ebbec`. One of them has two Chinese characters in the middle of its English text. The first text counts, so it stays.
- **The vectors:** the development searches, embedded again in the same run, have a cosine of at least 0.99999 (0.6B) and 0.9997 (4B) to the stored ones. One question has no stored query and is searched as it was typed.
- **4,984 pairs** of a question and a passage, over 2,064 passages: 3,636 for the three rows and 1,348 more for the other two. 1,172 of them hold evidence, 355 a direct answer. That gives 1,217 quotes for 115 of the 131 questions.
- **The readers:** 33 (Sonnet), one for each sheet, and three (Opus) who read 508 pairs again without seeing the grades. **94.5% of the grades are the same** (kappa for evidence or none 0.89); the second reader is higher on 12 pairs and lower on 16. No sheet has more than two misses, so none was read again.
- **One sheet is uneven:** the 31st has 264 pairs, the smallest 96. The sheets were cut by their length in characters, and the passages of this one belong to more questions each. Its reader saw every line and left out no pair.
- **Who wrote the grades:** the readers wrote each one themselves, also the zeros. Five of the 33 typed a part of their lines into a shell command instead of the tool named for it, 294 of the 4,984. No script filled any in.

## Results of G1 and G2

December 28, 2026, 181 development questions, all labels, nothing left unjudged. The labels were pushed at 18:13 (`cdddb3af`), the first score came after that.

- **The better one is combination 1:** the base with small vectors (binary, rescored) and HyDE. It reads **+0.025 [+0.008, +0.045]** more than the base; [**not confirmed on the test questions**](#results-of-g3), +0.030 [−0.006, +0.065]. Combination 2 reads the same (−0.001 [−0.032, +0.030]) and is dearer.
- **It does not close the gap.** To the target −0.021 [−0.046, +0.003] is left in read recall, where no gap is shown any more, but in read hit it stays behind: −0.050 [−0.094, −0.011]. To the 4B without BM25 −0.058 [−0.095, −0.020] is left in read recall. **By the rule: stays behind.**
- **The parts add up, because there is really only one.** All of the gain is HyDE's. The small vectors cost nothing that can be shown.
- **More parts do not help.** The "best" value of every part together gives no more than HyDE alone.

| At 24,000 characters | Read recall | Less the base | Read hit | Less the base | Result |
|---|---|---|---|---|---|
| Base | 0.395 | | 0.851 | | |
| **Combination 1** | **0.421** | **+0.025 [+0.008, +0.045]** | 0.862 | +0.011 [−0.022, +0.044] | gain |
| Combination 2 | 0.420 | +0.025 [−0.009, +0.057] | 0.862 | +0.011 [−0.044, +0.066] | not worse |
| Target | 0.442 | **+0.047 [+0.027, +0.067]** | 0.912 | **+0.061 [+0.028, +0.099]** | gain |
| The 4B, vectors alone | 0.478 | **+0.083 [+0.046, +0.119]** | 0.901 | +0.050 [0.000, +0.099] | gain |

| Less the large model | Read recall | Read hit |
|---|---|---|
| Combination 1 less the target | −0.021 [−0.046, +0.003] | **−0.050 [−0.094, −0.011]** |
| Combination 1 less the 4B, vectors alone | **−0.058 [−0.095, −0.020]** | −0.039 [−0.088, +0.011] |
| Combination 2 less the target | −0.022 [−0.057, +0.012] | −0.050 [−0.099, 0.000] |

**Combination 2 did not do better against the target,** although the word for it is "no gap shown". Its means are the same; only its intervals are wider and just reach 0.

### One part out at a time

Read recall. *Lost:* what the combination loses when this part goes back to the base's value; below 0 it is better without the part.

| Part of combination 1 | Lost without it | Its gain alone |
|---|---|---|
| Binary, rescored | −0.001 [−0.003, +0.002] | −0.003 [−0.010, +0.002] |
| HyDE | **+0.029 [+0.010, +0.050]** | **+0.026 [+0.008, +0.045]** |
| *Combination less the sum of its parts* | +0.003 [−0.003, +0.010] | no difference to the sum shown |

| Part of combination 2 | Lost without it | Its gain alone |
|---|---|---|
| Overlap 0 | −0.002 [−0.012, +0.006] | +0.001 [−0.004, +0.006] |
| Title and section | −0.014 [−0.031, +0.002] | +0.006 [−0.010, +0.021] |
| Int8 | −0.001 [−0.004, 0.000] | 0.000 [0.000, 0.000] |
| Stemmed BM25 beside the vectors | +0.011 [−0.014, +0.035] | +0.005 [−0.022, +0.032] |
| HyDE | +0.007 [−0.008, +0.024] | **+0.026 [+0.008, +0.045]** |
| *Combination less the sum of its parts* | −0.013 [−0.037, +0.011] | no difference to the sum shown |

- **HyDE gives less beside the other parts,** +0.007 instead of +0.026. That it is really less was not tested.
- **Without title and section combination 2 would read the most of all,** +0.039 [+0.009, +0.069] over the base and +0.014 [−0.013, +0.040] over combination 1. It is not taken: it was found by looking at the scores, and no difference to combination 1 is shown.
- **How firm is combination 1?** 63 questions get better and 29 worse. The gain without its best question is 0.020, without the best five 0.011.

### What it costs

| | Base | Combination 1 | Combination 2 | Target | The 4B, vectors alone |
|---|---|---|---|---|---|
| Vectors to make | 8,648 | 8,648 | 8,609 | 8,648 | 8,648 |
| Index in memory / on disk | 16.9 / 16.9 MB | **1.1** / 8.4 MB | 8.4 / 8.4 MB | 42.2 / 42.2 MB | 42.2 / 42.2 MB |
| Graphics memory | 1.1 GB | about 5 GB: 1.1 and 3.9 for the writer | the same 5 GB | 7.7 GB | 7.7 GB |
| Preparation | 8 min on a T4 | 8 min | 8 min, and a finder for headings | 29 min | 29 min |
| Vector of the question, on a T4 | 52 ms | twice that | twice that | 66 ms | 66 ms |
| **The question on a home computer** | 0.08 s on the card | 0.17 s, and **8.2 s** for the writer, on the card | the same | **0.5 s on the processor** (0.9 in a second run), with 7.8 GB of ordinary memory and no graphics card | the same |
| Search | 15 ms | 2 ms | 15 ms | 35 ms | 31 ms |
| Calls of a small model | none | 1: about 125 tokens | 1: the same | none | none |
| Read by the answering model | 5,136 tokens | 5,134 | 5,133 | 5,129 | 5,137 |

**So the small system is not clearly the cheaper one any more.** It saves a third of the graphics memory and nearly all of the index's. But at home each question waits 8.2 s for its writer on a graphics card, while the 4B needs 0.5 to 0.9 s without one. The 4B needs a large card only once, to embed the works.

- **How the 8.2 s was measured:** 20 development questions drawn at random, after 3 to warm up, one at a time, in plain Hugging Face `transformers` with 16 bits, on a laptop's RTX 5060: 15.6 tokens a second. It is one run, and what else the laptop did meanwhile was not recorded.
- **It was not made faster.** The same card wrote 60 tokens a second in batches of three, and programs made for serving were not tried.

### With other labels

**The better one is the same with every set.**

| Labels | Combination 1 less the base | Less the target | Combination 2 less 1 |
|---|---|---|---|
| As decided | **+0.025 [+0.008, +0.045]** | −0.021 [−0.046, +0.003] | −0.001 [−0.032, +0.030] |
| The second readers' grades where they differ (18 pairs) | **+0.025 [+0.008, +0.045]** | −0.022 [−0.047, +0.002] | −0.001 [−0.032, +0.030] |
| First grades of sheets 36 and 39 | **+0.025 [+0.008, +0.045]** | −0.022 [−0.046, +0.002] | −0.001 [−0.032, +0.030] |
| All labels, the 178 questions with evidence before this series | **+0.020 [+0.004, +0.036]** | **−0.027 [−0.050, −0.006]** | −0.001 [−0.033, +0.030] |
| Only the labels from before this series | **+0.018 [+0.002, +0.034]** | **−0.023 [−0.046, −0.002]** | −0.015 [−0.049, +0.020] |

- **On the 178 questions a gap to the target is shown in read recall too.** One question makes that difference: r277 got its first evidence in this series, combination 1 reads it and the target does not. So "no gap is shown" in read recall hangs on a single question.
- With only the earlier labels combination 2 is "undecided" against the base; 16.5% of what it reads was unjudged then, against 5.0% for combination 1.
- **No winner of A to F changes** when all of them are scored again with the 607 new labels. One verdict does, 256 int8 with the vectors alone, from "answers lost" to "undecided". It decides nothing.

## Results of G3

December 28, 2026, 131 test questions, 115 of them with evidence. The labels were pushed at 19:58 (`4a266e73`); the one scoring run came after that. By [the rules written before](#how-g3-is-decided):

1. **Combination 1 against the base: not worse, so HyDE's gain is not confirmed.** It reads +0.030 [−0.006, +0.065] more, and the interval holds zero.
2. **Combination 1 against the target: no gap shown,** −0.022 [−0.069, +0.023].
3. **Beside the two answers:** the 4B does read more than the plain small system on questions that nothing was tuned on, +0.052 [+0.016, +0.088].

| What decides: evidence of the three rows (1,046 quotes) | Read recall | Less the base | Read hit | Less the base |
|---|---|---|---|---|
| Base | 0.648 | | 0.957 | |
| **Combination 1** | 0.678 | +0.030 [−0.006, +0.065] | 0.957 | 0.000 [−0.043, +0.052] |
| Target | 0.700 | **+0.052 [+0.016, +0.088]** | 0.974 | +0.017 [−0.017, +0.052] |
| *Combination 1 less the target* | | −0.022 [−0.069, +0.023] | | −0.017 [−0.061, +0.026] |

| Deciding nothing: evidence of all five rows (1,217 quotes) | Read recall | Less the base | Read hit |
|---|---|---|---|
| Base | 0.578 | | 0.957 |
| Combination 1 | 0.604 | +0.026 [−0.008, +0.059] | 0.957 |
| Target | 0.627 | **+0.049 [+0.016, +0.083]** | 0.974 |
| The 4B, vectors alone | 0.640 | **+0.062 [+0.017, +0.107]** | 0.957 |
| The 0.6B, vectors alone | 0.574 | −0.004 [−0.057, +0.049] | 0.939 |
| *Combination 1 less the target* | | −0.022 [−0.068, +0.021] | −0.017 [−0.061, +0.026] |

Both versions give the same two words. The intervals of the target's read hit were worked out afterwards from the saved run, as was the one of the 4B without BM25 below.

**What it means**

- **"Not confirmed" is not "disproved".** Combination 1 reads more on 39 questions, less on 24 and the same on 52. A gain is still possible, and so is none. The plan expected this word in 3 of 10 cases even if the gain were as large as on the development questions.
- **"No gap shown" is not "as good as".** It was expected in 4 of 10 cases even if the gap were as large as there. "Reaches the target" would have needed a lower end above −0.02; it is −0.069.
- **What is left for the choice:** a tuned small system that is not shown to read more than the plain one, and that [waits 8.2 s for each question](#what-it-costs) at home. The 4B is shown to read more than the plain one, and it waits less than the tuned one.
- **BM25 beside the 4B:** on the development questions the 4B read more without it. Here that is not shown: +0.014 [−0.020, +0.043] for the vectors alone, worked out from the saved run.

**What could be asked about this run**

- **The text with two Chinese characters** was searched as it was written. It is one of 131, and the rule was that the first text counts.
- **The uneven sheet,** 264 pairs for one reader, was not read worse as far as can be seen: 26 of its pairs were read again blind, and all 26 grades are the same.
- **These values cannot be set beside those of G1.** Here the evidence comes from three rows (or five), there from many rounds. Only the words and the signs can be compared.
- One family of models wrote the questions and the labels, and no person graded.

## Results of G4

December 28, 2026, 100 test questions, 200 answers. The answers were pushed at 22:23 (`3a361dc6`); the judgements at 23:22 (`7e39f6c0`); the one scoring run came after that. By [the rules written before](#how-g4-is-decided), with the change of judge named there.

**No difference shown.** The answers with the large model score **+0.02 [−0.17, +0.21]** against the small one. The interval holds zero. That is not "equal".

| 100 questions | A better | B better | No real difference | Sign test |
|---|---:|---:|---:|---:|
| `grok-4.7` | 45 | 47 | 8 | p = 0.92 |

| B against A, `grok-4.7` | All 100 |
|---|---|
| **In all (main measure)** | **+0.02 [−0.17, +0.21]** |
| Answers the question | +0.03 [−0.08, +0.14] |
| Correct | +0.07 [−0.06, +0.20] |
| Useful and concise | 0.00 [−0.18, +0.19] |
| At equal length | +0.05 [−0.12, +0.21] |

- **The longer answer wins 63 of 89** pairs whose lengths differ and whose verdict is not a tie. Adjusted for length the main measure stays around zero.
- **What was expected from the labels holds in the reading, not in a shown gain of the answers.** Both sets read a direct answer on 55 questions, only A on 0, only B on 1. Of the 100, the large model reads more of the evidence for 37, the small one for 23, both the same share for 28, and 12 have none.

Everything below is secondary and decides nothing.

| Of these | Questions | In all, B against A |
|---|---:|---|
| The large model reads more evidence | 37 | +0.30 [0.00, +0.57] |
| The small one reads more | 23 | +0.13 [−0.26, +0.52] |
| Both read the same share | 28 | **−0.57 [−0.82, −0.29]** |
| No evidence is known | 12 | +0.33 [−0.17, +0.83] |

- **Where both read the same share, the small model's answers are preferred.** That interval lies below zero. It was not the measure that decides, and it was not written down as one.
- **Where the large model reads more, the answers lean its way,** and the interval of the main measure there just holds zero. "Answers the question" in that group is +0.19 [+0.03, +0.35].
- **Says that the works hold no answer:** the judge found no answer in the passages of 12 questions. Both answers said so on 0, only A on 0, only B on 0, neither on 12.

| Sentences that name a source, checked by `grok-4.7` | A | B |
|---|---:|---:|
| All | 195 | 193 |
| Held by the works named | 127 (65%) | 122 (63%) |
| Only by another | 2 (1%) | 1 (1%) |
| By none | 66 (34%) | 70 (36%) |

**Unsupported claims: no difference shown,** +0.04 for each answer [−0.11, +0.18] for sentences held by none. Answers that name a work: 90% of A, 88% of B.

| Cost for each answer, median | A | B | Median of the differences |
|---|---:|---:|---|
| Time to the first text | 0.95 s | 0.93 s | +0.04 s [−0.04, 0.09] |
| Time to the first sentence shown | 1.20 s | 1.24 s | +0.03 s [−0.07, 0.14] |
| Whole answer | 1.45 s | 1.48 s | −0.02 s [−0.14, 0.10] |
| Tokens in | 8,291 | 8,173 | **−70 [−101, −26]** |
| Tokens out | 70 | 72 | +2 [−8, 7] |
| Words | 53 | 55 | +2 [−3, 7] |
| Passages given / works given / works cited | 22 / 10 / 1 | 19 / 8 / 1 | −2 / −2 / 0 |

The large model is given fewer passages and fewer input tokens, because its pieces fill 24,000 characters sooner. No difference in the times is shown.

**The judge.** `grok-4.7` chose left 51 times, right 41, and no real difference 8. Of the 20 pairs shown again with the sides swapped, 15 kept the same verdict, 4 stayed on the same side, and 1 moved to or from "no real difference". Two-judge agreement is not reported: only one judge read the sheets.

**Run:** 213 requests to `gemini-3.5-flash-lite`, 9 of them without an answer and asked again. No question had to be left out. The judging took 27 sessions.

**Limits**

- **`grok-4.7` replaced Claude** (`claude-opus-5-6` and `claude-sonnet-5-6`) because Claude hit its weekly usage limit. It is a **single judge from a different model family** than the earlier Claude-judged answer comparison. Absolute numbers are not directly equivalent to that round. Swapped-repeat self-consistency is reported; two-judge agreement is not.
- **"No difference shown" is not "equal".** With 100 questions a real difference of about 0.23 is found 4 times in 5. A smaller gain of the large model is still possible, and so is none.
- **One answer for each question,** and the model does not write the same one twice. Part of any preference is that chance.
- **No person judged.** The questions and the labels of G3 also come from AI models.
- **Nothing is known about the user,** there is no conversation before the question, and the log is empty.
- The two answer comparisons can stand side by side, but they had other questions, pieces and judges.
- Nothing in the app depends on this result.

The answers are in [`models-answers.jsonl`](../web/lib/ai/eval/answers/models-answers.jsonl), the judgements in [`models-judgements.json`](../web/lib/ai/eval/answers/models-judgements.json), and the scores by pair in [`models-scores.jsonl`](../web/lib/ai/eval/answers/models-scores.jsonl).

```sh
cd web
npx tsx lib/ai/eval/answers/run.ts report --test models --pieces <folder of the base's passages>
```

### Evidence against waiting

<img src="./images/rag-cost.svg" width="760" alt="Two panels, one for the development and one for the test questions, each with the evidence read less that of the plain small system against the wait for a question at home. In both the large model stands higher and waits half a second; the tuned small system waits 8.4 seconds. Its gain is shown on the development questions and not on the test questions. The numbers are in the tables.">

- **Two panels, because the scales differ.** Each compares three systems with each other; heights must not be compared from one panel to the other.
- **The wait** is the vector of the question, the writer and the search, from the table of [costs](#what-it-costs). For the 4B it is its first run, 0.5 s; a second took 0.9. The small model used a graphics card and the 4B only a processor, so this compares what each needs at home, not the models on equal machines.
- **In the panel of the test questions no gap between the large and the tuned small system is shown,** although one dot is higher.

## Costs reported for every setting

Vectors to make · index in memory and on disk · graphics memory · preparation, in minutes on a T4 · time for one search · calls of a small model for one question · tokens read (characters / 4.66)

## Rules that stay

- The 131 test questions stayed closed until G3, and nothing is tuned on them now. The jobs for the graphics card get the development questions only; for G3 they get the test questions by the flags named in its plan.
- G4 asked Gemini only under the rule written before the first answer: at most 230 requests, free tier, nothing but the public texts and our own test questions.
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

### The vectors for the test questions

**Nothing has to be rented or waited for.** G3 needs no new vector of a piece, only what belongs to 131 questions, and a computer at home can make all of it.

| What | Where | Time | Check on development questions |
|---|---|---|---|
| HyDE's texts | The laptop's card, 3.9 GB, one at a time | 7.4 s each with loading, about 16 minutes for all | 170 of 196 are word for word those of the batches |
| The 0.6B's vectors | The laptop's card, 1.1 GB | seconds | Cosine to the stored vectors at least 0.99999 |
| The 4B's vectors | The processor (8 threads, a computer with 32 GB), 16-bit (`bfloat16`), 7.8 GB of memory | 0.5 s each in a first run, 0.9 in a second | Cosine to the stored vectors of the T4 at least 0.9997. In the first run with 407 texts 99.3% of the first 21 pieces were the same |

```bash
cd rag     # <q>: a new folder outside git; <s2>, <base>: as below; <r>: a folder for the readers
python scripts/final_queries.py --out <q> --data <s2> --models <folder>              # add --part test --open-test
cd ../web
npx tsx lib/ai/eval/retrieval/final.ts  pool  --data <s2> --base <base> --asked <q> --todo <todo.json>    # the same two flags
npx tsx lib/ai/eval/retrieval/pool.ts   show  --rankings <todo.json> --only --depth 9999 --max 99999 --out <all.txt>    # add --split test
npx tsx lib/ai/eval/retrieval/sheets.ts split --folder <r> --sheet <all.txt>
#   the readers write their answers
npx tsx lib/ai/eval/retrieval/sheets.ts check   --folder <r>
npx tsx lib/ai/eval/retrieval/sheets.ts compare --folder <r>                          # who is read again
npx tsx lib/ai/eval/retrieval/pool.ts   take  --sheet <r>/sheets/s01.txt --answers <r>/answers/a01.txt    # each sheet
#   the labels are committed and pushed
npx tsx lib/ai/eval/retrieval/final.ts  score --data <s2> --base <base> --asked <q> --save <file>         # the same two flags
```

- The 4B's model files are 7.5 GB and stay outside git. No key and no request to Gemini: the planner's queries were stored with the questions. How many have none is counted when the file is opened.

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
