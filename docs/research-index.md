# Research index

The coach searches its knowledge base inside the web app. There is no research service to call or to wake. What was tried to improve the search is in [the RAG results](./rag-results.md).

## How a search works

1. `chatWithRagRetrieve` ([rag-client.ts](../web/lib/ai/research/rag-client.ts)) sends the search query, and nothing else, to `gemini-embedding-001`: one request per search, as with the RAG service.
2. At the same time the server instance reads `web/research-index/`, once in its life.
3. [research-index.ts](../web/lib/ai/research/research-index.ts) takes the 10 nearest passages by cosine similarity and the 10 best by BM25, and joins them by weighted reciprocal rank (0.5 each).
4. The model gets the best of them, whole: up to 12 passages and 24,000 characters for one answer, over all its searches ([coach-limits.ts](../web/lib/ai/coach-limits.ts), [measured](./rag-improvement.md#round-3-real-answers-with-twice-the-text)).

The ranking is that of the Python service in [`rag/`](../rag/README.md), with the settings the deployed one ran with. Only the amount of text for an answer has changed since: it was 12,000 characters and at most 8 passages. Passage ids, titles, sources, snippets and scores are the same too. A search that fails is reported to the user as before; it never falls back to a weaker search.

| File | Content |
|---|---|
| `passages.json.gz` | Text of 4,064 passages from 233 works, and the word list for BM25 |
| `vectors.bin` | One vector of 768 values per passage, as 16-bit integers |
| `titles.json` | The title the coach shows for each work, for a public page with its publisher; `--titles` writes only this file and the next two |
| `links.json` | Where each work can be read, from `rag/data/credits.json`; the coach's sources open it |
| `bylines.json` | Whose each work is and its licence, shown under its title |
| `SOURCES.md` | Title, authors, link and licence of every work, and the works left out |

This repository is public. A licence that forbids changed versions, or none that is open, therefore keeps a work out (`mayShip` in [`credit-lines.mjs`](../web/scripts/credit-lines.mjs)). Non-commercial licences are allowed since December 26, 2026, because the app is free. The index is from before that: 21 works (349 passages) of the database are not in it, two of them only for a non-commercial licence. Neither are 8 works (196 passages) with no use for this app and 53 passages that hold no findings. Titles, authors and licences come from the publishers' records in PubMed Central or Crossref, stored in [`credits.json`](../rag/data/credits.json).

**The live library stays at these 233 works and 4,064 passages** (decision of the owner, December 28, 2026). [The larger collection](./kb-expansion.md) is only for the local experiments.

## Changing the knowledge base

Not planned; this is how it works. A new build would also take in the two works held back only for a non-commercial licence, PMC12302384 and PMC13202672 (27 passages). To keep them out, name them in `index_exclude.json` first.

Give a new work its `pmcid` or `doi` in `rag/data/sources.yaml` (harvested works have one) and its file name in `cloud_keep.txt`, and run [`rag/scripts/fetch_credits.py`](../rag/scripts/fetch_credits.py). The id must be that of the very edition the text comes from. The script compares the licence with the one at Crossref; when they differ it records the stricter one, which keeps the work out of the index, and ends with an error. Ingest into Supabase with [`rag/scripts/ingest_seed_kb.py`](../rag/scripts/ingest_seed_kb.py), then from `web/`:

```sh
node --env-file=.env.local scripts/build-research-index.mjs --download <file outside the repository>.jsonl
npx vitest run lib/ai/research/__tests__/research-index.test.ts
```

The download only reads. The build uses the stored vectors and calls no model; it stops when a work has no credit. Each new index adds about 11 MB to the git history, so collect changes before rebuilding.

A work with no use for this app is named, with the reason, in [`index_exclude.json`](../rag/data/index_exclude.json): it stays in the database and is not shipped. Leave out only what is clearly off topic, and nothing that a question in `golden_dataset_en.json` expects.

A passage without findings, such as a list of references, is named in [`passages_exclude.json`](../rag/data/passages_exclude.json) by its work, number and the SHA-256 of its text, with the reason. Read it to the end first, and keep it when any part can be used. The build stops when a named passage is not in the rows with exactly that text (after a new ingest it has to be read again), and when a work would lose all its passages.

## Compared with the RAG service (December 22, 2026)

40 of the then 73 questions in [`golden_dataset_en.json`](../rag/eval/golden_dataset_en.json), 37 of them in scope, were embedded once and the vectors used for both sides. The old side is the service's own code reading the production database. For the one question also asked of the deployed service, the order was identical.

| First passages | Measure | RAG service | Same 250 works | Shipped then, 229 works |
|---|---|---:|---:|---:|
| 3 | expected source found | 0.730 | 0.730 | 0.730 |
| 3 | expected keywords found | 0.859 | 0.859 | 0.876 |
| 5 | expected source found | 0.838 | 0.838 | 0.811 |
| 5 | expected keywords found | 0.903 | 0.903 | 0.903 |
| 8 | expected source found | 0.919 | 0.919 | 0.946 |
| 8 | expected keywords found | 0.914 | 0.914 | 0.914 |

With the same works, the first 8 passages are the same in the same order for 39 of 40 questions; in the last one the database's approximate vector index had missed a passage. The word search alone gives the same first 10 for all 73 questions. So every difference in the last column comes from the works left out:

| Question | Expected sources found, service → shipped |
|---|---|
| `eval_028` tempo and eccentric emphasis | first 3 and 5: 2 of 3 → 0; first 8: 2 of 3 → 1 of 3. Two of its three expected works are left out. Keywords unchanged. |
| `eval_031` cluster sets | first 3 and 5: 2 of 3 → 1 of 3. One expected work is left out. Keywords unchanged. |
| `eval_002` | first 3: none → found; keywords 0.6 → 0.8 |
| `eval_057` | first 3: keywords 0.8 → 1.0 |
| `eval_058` | first 3: keywords 0.8 → 1.0; first 8: none → 1 of 3 |

The other 32 questions in scope score the same. The 33 questions that were not embedded were compared by word search only. `research-index.test.ts` repeats the comparison in CI from the stored vectors, without calling a model.

| Time | RAG service on its free host | In the app |
|---|---:|---:|
| Waiting for a sleeping server | 41 to 59 s | none |
| First use in a new server instance: reading and checking the index | – | 95 to 114 ms (8 runs) |
| Embedding the query | included below | median 278 ms, 231 to 623 ms (40 runs) |
| Ranking | included below | median 11 ms, at most 18 ms (200 runs) |
| Whole search, warm | 8.4 to 8.8 s (3 runs) | 183 to 194 ms (3 runs); 445 ms with reading the index |

The right column was measured on a development computer, not on Vercel. The coach gives up on a search after 8 s, so the free host was too slow even when awake.

## New works and off-topic works (December 25, 2026)

[Twelve works](./kb-batch-2026-12-24.md) (201 passages) came in and eight off-topic ones (196 passages) went out. The same 40 stored questions, 37 of them in scope, on the index before and after:

| First passages | Measure | Before, 229 works | Now, 233 works |
|---|---|---:|---:|
| 3 | expected source found | 0.730 | 0.730 |
| 3 | expected keywords found | 0.876 | 0.865 |
| 5 | expected source found | 0.811 | 0.757 |
| 5 | expected keywords found | 0.903 | 0.914 |
| 8 | expected source found | 0.946 | 0.919 |
| 8 | expected keywords found | 0.914 | 0.924 |

The first 8 passages are the same for 17 of the 40 questions. Three questions lose the expected source, because passages of "No Time to Lift?" come before it:

| Question | Expected source | What came in |
|---|---|---|
| `eval_019` sets a week | rank 4 → 6 | on the question: volume and diminishing returns |
| `eval_048` muscle soreness | rank 4 → 6 | on the question: stretching does not reduce it |
| `eval_058` older adults | rank 8 → 10 | only partly: how little training keeps muscle. A small real loss. |

The expected sources were named when the new works did not exist here, so a better new passage counts as a miss. One new passage is plainly off the question: weight regain after medication, third for `eval_057` (HIIT).

The 11 questions about the new works (`eval_116` to `eval_126`), written before any search:

| First passages | Expected source, before → now | Expected keywords, before → now |
|---|---:|---:|
| 3 | 0 → 1.000 | 0.455 → 0.955 |
| 5 | 0 → 1.000 | 0.545 → 1.000 |
| 8 | 0 → 1.000 | 0.591 → 1.000 |

The expected work is first for all 11. Before, it could not be found, because it was not there. `research-index.test.ts` keeps both comparisons in CI; its limits for the 40 old questions were set anew from this table.

Of the first 8 passages the RAG service found, 0.953 were found here before and 0.863 after: works left and others came in. The limits in CI changed with it: expected source 0.94 → 0.91, expected keywords 0.91 → 0.92, passages shared with the service 0.95 → 0.86.

## Passages without findings (December 25, 2026)

53 passages of nine works were read in full and left out. No work lost all of its passages, and the others kept their text and vector.

| Kind | Passages | Works |
|---|---:|---:|
| Lists of references, with the publication details after them | 24 | 5 |
| Plan of a study without results | 14 | 1 |
| Letters between reviewers and authors | 13 | 2 |
| A blank questionnaire | 2 | 1 |

Twelve passages beside them stay, because part of each can be used: the six in which a list or the letters start, or that come right before, hold a conclusion or recommendations, and six of the plan hold its introduction, figures on screening questionnaires, definitions and bands of energy availability. Statements of funding and interests stay too: they are mostly the end of a useful passage.

The same stored questions, on the index before and after. The middle column is the old index again, but the 53 passages earn no credit there:

| First passages | Measure (37 old questions) | Before, 4,117 passages | Before, without credit for the 53 | Now, 4,064 passages |
|---|---|---:|---:|---:|
| 3 | expected source found | 0.730 | 0.676 | 0.676 |
| 3 | expected keywords found | 0.865 | 0.850 | 0.859 |
| 5 | expected source found | 0.757 | 0.703 | 0.703 |
| 5 | expected keywords found | 0.914 | 0.897 | 0.897 |
| 8 | expected source found | 0.919 | 0.919 | 0.892 |
| 8 | expected keywords found | 0.924 | 0.919 | 0.919 |
| 8 | passages shared with the RAG service (40 questions) | 0.863 | 0.853 | 0.828, or 0.874 without the 53 on its side |

The plain numbers go down. Within 3 and 5 passages that is only credit the 53 should never have had. The earlier numbers in this document include it too: within 5 passages the expected source was found for 0.811 with 229 works and 0.757 with 233, but without that credit for 0.784 and 0.703. Within 8 passages one question is a real loss, `eval_028`.

The 11 questions about the works of December 24 score the same as before in every row (1.000 for the expected source). The first 8 passages are the same for 23 of the 40 old questions. The 53 took 11 of the 200 first-five places, in 7 questions.

| Question | What changed |
|---|---|
| `eval_012` warm-up | The blank questionnaire was first and second and counted as the expected source. The work's real passages are now 6th and 8th, before 7th and 9th. |
| `eval_009` sets a week | A list of references was third and counted. The work's real passages are 6th to 8th, before 6th, 8th and 9th. |
| `eval_028` tempo | **A small real loss.** Expected source rank 7 → 9, because the word search weighs words by the passages there are. |
| `eval_011` cardio and strength | The keyword "recovery" stood only in the title of a cited paper. |

The limits in CI, within 8 passages: expected source 0.91 → 0.89, expected keywords 0.92 → 0.91, and passages shared with the service 0.86 → 0.87, counted without the 53. The first is lower for the loss in `eval_028`, the second for the keyword in `eval_011`.

## Switching over and back

The search in the app is the default, so merging it switches over. It needs `GOOGLE_AI_STUDIO_API_KEY`, which the app already has.

To go back, set `RESEARCH_BACKEND=service` in Vercel and redeploy; `RAG_SERVICE_URL` and `RAG_API_KEY` are used as before. The service on Render is suspended, so it has to be resumed there first. On its free host this brings the old problem back: nothing keeps the service awake any more, and even awake it needed 8.4 to 8.8 s, longer than the coach waits, so most searches would fail. Going back is useful with a faster host, or together with a revert of the change that removed the wake-up.

The service holds no data of its own: passages and vectors are in the Supabase table `rag_kb_chunks`, code and settings in this repository, and its Redis cache only repeats earlier results. The search in the app works in production, and the service is suspended. Keep the Supabase table: the index is built from it.
