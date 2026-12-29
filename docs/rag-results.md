# RAG experiments: results on one page

**How much does each part of a retrieval system give, and what does it cost?** I compared the size of the embedding model, vector dimensions, chunk size, rerankers and context length on my own test set. The models under test are open and ran on my computer or on free T4 GPUs; context length was tested with the app's own Gemini models. December 26–27, 2026. Each result links to the [full record](./rag-improvement.md). A [second series](./rag-experiments-2.md) asks how far a small, cheap system can be tuned: of 36 settings one helped on the development questions, a made-up answer searched beside the question (HyDE). That gain is [**not confirmed on the test questions**](./rag-experiments-2.md#results-of-g3): +0.030 [−0.006, +0.065] evidence read. The larger model does read more there than the plain small system, +0.052 [+0.016, +0.088]; between it and the tuned one no gap is shown, −0.022 [−0.069, +0.023], which does not prove them equal. [Real answers with the two models](./rag-experiments-2.md#results-of-g4) show no difference: +0.02 [−0.17, +0.21], judged by `grok-4.7` after Claude hit its usage limit; that is not equal.

<img src="./images/rag-results.svg" width="760" alt="Chart of ten comparisons with their 95% intervals. More evidence is read with 24,000 characters of context, with 1,800-character chunks under the 0.6B model, and slightly more with Qwen3-Reranker-0.6B. Less is read with the 0.6B model against the 4B, with 256 dimensions, and with the MiniLM reranker. No difference is shown for the other four. The numbers are in the table below.">

*Each row is a comparison of its own, so rows with different baselines cannot be added up.*

## How it was measured

- **Own test set:** 357 questions in the words of users, over 233 open-access works on training and nutrition (4,064 passages). Settings are chosen on the 196 development questions in scope.
- **Labels:** the first passages of several searches were [pooled and read](./rag-improvement.md#labels) without showing which search found them. Evidence is an exact quote, so it stays valid when the text is cut in another way. In the largest round, 5,130 pairs, a second model graded a tenth again blind; 90.7% got the same grade. The last round, 600 pairs, had no second reading.
- **"Evidence read":** the share of all known evidence that is in the text the answering model gets (*read recall* in the record). Except for the context length itself, both sides get the same number of characters.
- **Public check:** [NFCorpus](./rag-improvement.md#a-second-test-nfcorpus), 3,633 medical abstracts and 323 test queries. My runner's BM25 scores are [within 0.003](./rag-improvement.md#checked-against-published-scores) of published ones.
- **Rules first:** from round 2 on, the rule for deciding was written down before the scores were seen. Where no difference is shown, the cheaper option wins.

## Results

Differences come with a 95% interval. "No difference shown" means that the interval holds zero, not that the two are equal.

| Question | Result | Decision |
| --- | --- | --- |
| **Embedding model:** Qwen3 0.6B or 4B? | At 24,000 characters the 0.6B reads less evidence: [−0.078 [−0.110, −0.050]](./rag-improvement.md#small-against-large-the-answer). On NFCorpus the 4B leads by [+0.047 [0.033, 0.063]](./rag-improvement.md#first-results-on-nfcorpus) nDCG@10. | The 4B is better, but takes [7.7 instead of 1.1 GB](./rag-improvement.md#small-against-large-the-answer) of graphics memory. |
| **Can smaller chunks make up for the smaller model?** | 0.6B with 1,800-character chunks against the 4B with 3,500: [+0.028 [−0.010, 0.066]](./rag-improvement.md#small-against-large-the-answer), no gap shown. With only the labels from before the small chunks were judged, the 0.6B is just behind: −0.040 [−0.081, −0.000]. | The 0.6B with smaller chunks is the cheaper choice. This does not compare the models alone. **Tried since:** [with the same 1,800-character chunks the 4B is ahead again](./rag-experiments-2.md#base-and-target-1), by +0.047 [0.027, 0.067] when both also use BM25, and by +0.083 [0.046, 0.119] when the 4B searches with its vectors alone. |
| **Dimensions:** how short can the vectors be? | Own questions, 4B at 12,000 characters, against 2,560: [1,024: 0.000 [−0.014, 0.016]; 512: −0.014 [−0.035, 0.006]; 256: −0.032 [−0.053, −0.011]](./rag-improvement.md#small-against-large-the-answer). NFCorpus, 0.6B, nDCG@10 against 1,024: [512: −0.014 [−0.021, −0.008]; 256: −0.024 [−0.034, −0.013]](./rag-improvement.md#first-results-on-nfcorpus). | The 4B at 1,024 has an index 2.5 times smaller, with no loss of evidence shown, though it ranks slightly worse. Losses at 512 and 256 look larger than they are on my questions, because part of what they find was never judged. |
| **Chunk size:** 3,500, 1,800 or 1,000 characters? | 0.6B with BM25, 1,800 against 3,500: [+0.118 [0.087, 0.151]](./rag-improvement.md#b-chunking); with only the earlier labels +0.067 [0.035, 0.100]. 1,000 against 1,800: +0.028 [−0.000, 0.056], no difference shown. | 1,800 under the 0.6B, for about twice the vectors. 1,000 would need about four times as many. |
| **Rerankers:** does sorting again help? | [Qwen3-Reranker-0.6B +0.030 [0.008, 0.051]; gte +0.022 [−0.005, 0.049]; MiniLM −0.031 [−0.061, −0.005]](./rag-improvement.md#a-reranking). Qwen and gte do rank better, by 0.040 and 0.048 nDCG@10. | None. Qwen's gain is small, and no more answers read are shown. Only MiniLM is light enough to fit easily into the app's server function, and it made things worse. |
| **Context length:** 12,000 or 24,000 characters? | [+0.141 [0.124, 0.158]](./rag-improvement.md#round-2-reranking-and-chunking) evidence read. More text can only raise this, so [100 pairs of real answers were compared blind](./rag-improvement.md#result): +0.17 [0.01, 0.33] for the longer context, on a scale from −1 to +1. Unsupported claims: no difference shown. | 24,000, for about 2,600 more input tokens an answer. The gain is small and close to the edge; adjusted for answer length it is +0.14 [−0.01, 0.30]. |
| **Collection:** what would more works add? | 79 questions had no known answer in the 233 works. An answer could be found for [39 of them with 326 more works](./rag-improvement.md#b-what-a-larger-collection-would-add), 45 with 583 more, and 57 in all 2,730. Nine of the 57 are weak. | Works on thin topics add most. Not measured: how far new passages push old ones down. The live library stays at 233 works; the larger collection is only for these experiments. |
| **Source numbers:** can the prompt stop the model from crediting a source with too much? | Share of unsupported sentences, first 40 questions. Two stricter wordings: [+9 points [−1, 20] and +2 [−8, 12]](./rag-improvement.md#the-two-trials). A quote behind each sentence: [−7 points [−17, 1]](./rag-improvement.md#the-trials-of-round-5), where the rule asked for half the share. A quote before it broke the text of 12 of 40 answers. | None of the four shipped. They failed in the trial, so the 89 questions kept for a confirmation were never asked. |
| **The larger embedding model, in the answers:** Qwen3 4B or 0.6B? | [+0.02 [−0.17, +0.21]](./rag-experiments-2.md#results-of-g4) on a scale from −1 to +1. At equal length +0.05 [−0.12, +0.21]. | No difference shown, which is not equal. `grok-4.7` judged alone after Claude hit its usage limit. |

## What the live app took over

The coach now gets up to 24,000 characters and 12 passages for an answer, instead of 12,000 and at most 8. Everything else stays: Gemini's vectors, 3,500-character chunks, 233 works and no reranker. The smaller chunks won under the 0.6B. Whether they also help under Gemini's vectors stays open; embedding the collection again to find out is not planned.

## Limits

- **AI models did all the grading.** Claude wrote the questions and labels and judged the earlier answers. G4 was judged by `grok-4.7` alone, after Claude hit its usage limit. No person graded anything.
- **Results under a local model are not proven for Gemini's vectors.** Model size, dimensions and chunk size were compared under Qwen3.
- **Two comparisons were tried on the test part,** on December 28, 2026: [the tuned small system against the plain one and the 4B](./rag-experiments-2.md#results-of-g3), and [the real answers of the 0.6B and the 4B](./rag-experiments-2.md#results-of-g4). All other numbers on my own questions come from the development part, which was also used to choose settings.
- **Small steps stay undecided.** Between two models, a true difference in evidence read has to be about [0.04 to 0.05](./rag-improvement.md#what-our-questions-can-tell-apart) to be found 4 times in 5.
- One domain, in English, and one answer for each question and setting.

## Run it again

The questions, labels, query vectors and answers are in the repository. These commands need Node.js 24, no key and no model:

```sh
cd web
npm ci
npx tsx lib/ai/eval/retrieval/run.ts --causes                    # the app's search, and why answers are missed
npx tsx lib/ai/eval/retrieval/run.ts --limit 12000 --k adaptive  # the same with the old context length
npx tsx lib/ai/eval/retrieval/settings.ts                        # context lengths and ranking weights
npx tsx lib/ai/eval/answers/run.ts report                        # the blind comparison of answers
npx tsx lib/ai/eval/answers/run.ts report --test models --pieces <folder>  # G4, the two embedding models
```

They use all labels made so far, so some values differ a little from tables in the record that used earlier ones.

Other models, dimensions, chunks and rerankers need the texts of the works, which are not in git, and in practice a graphics card: [embeddings](./rag-improvement.md#running-it-here) · [chunks and rerankers](./rag-improvement.md#running-it-1) · [NFCorpus](./rag-improvement.md#running-it-2).

**Data:** [`G1lollipop/fitness-retrieval-eval`](https://huggingface.co/datasets/G1lollipop/fitness-retrieval-eval) on Hugging Face · [test files in this repository](../web/lib/ai/eval/retrieval/)
