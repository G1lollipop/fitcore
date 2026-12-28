# RAG experiments, second series: the protocol

Written December 28, 2026, **before any score of a new setting was seen**. The first series is in [rag-results.md](./rag-results.md) and [rag-improvement.md](./rag-improvement.md).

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

- **Headings** are plain lines in most works, so a finder guesses them. It is checked by eye on 20 works and its errors are counted.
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
| Limit for a work | At most 3 pieces of one work |
| No near-duplicates | A piece is left out when half of its 8-word runs stand in what was already taken |

The order of the pieces does not change what is read, so it is tested with the answers in G4.

### The small model that writes

[Qwen3-1.7B](https://huggingface.co/Qwen/Qwen3-1.7B) (`70d244c`), without its thinking mode, 16-bit. Apache 2.0. **Why:** with the 0.6B it takes about 5 GB of graphics memory, less than the 7.7 GB of the 4B; a larger writer would give the saving back. It runs with the packages the vectors were made with. Newer models of 2 billion parameters exist and need other packages. So a loss in B or E holds for this writer, not for the idea.

## Measures

1. **Read recall** at 24,000 characters decides: the share of all known evidence that is in the text read.
2. **nDCG@10** is reported for the order. Not for A and not for neighbours, where ten places hold other amounts of text.
3. **Read hit** checks that nothing broke: is an answer among it?
4. **For A, B and C also the vectors alone,** because BM25 can hide a difference.

All on the 196 development questions in scope. Differences are to the base, paired by question, with a 95% bootstrap interval (10,000 draws).

**Noise:** the base cut is embedded a second time. That shows only what arithmetic changes, which should be almost nothing. How much moved borders change is shown by overlap 0.

## Rules for deciding

- **Gain:** the interval of read recall lies above 0, and that of read hit does not lie below 0.
- **Not worse:** the lower end of the interval of read recall is above **−0.02**, and the interval of read hit does not lie below 0. In C this has to hold with BM25 and for the vectors alone.
- **Anything else is "undecided"**, and the base's value stays.
- **Winner of a part:** the gain with the highest read recall. When the interval of its difference to a cheaper gain holds 0, the cheaper one. Without a gain, the cheapest setting that is not worse. Else the base.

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
- **Depth:** the first 24,000 characters of each list. If that makes more than **5,130** new pairs, the size of the second and largest round, the depth goes down to 16,000, 12,000 or 8,000 for the new settings, whichever is the largest that fits. This is fixed from counts, before any score.
- **Blind:** shuffled, without setting or score, by the rules of the fourth to sixth rounds. A second reader judges a tenth again.
- **Reported twice:** with all labels, and with only those from before this round. The share of what is read that nobody judged stands beside each result.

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
