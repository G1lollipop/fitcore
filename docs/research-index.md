# Research index

The coach searches its knowledge base inside the web app. There is no research service to call or to wake.

## How a search works

1. `chatWithRagRetrieve` ([rag-client.ts](../web/lib/ai/rag-client.ts)) sends the search query, and nothing else, to `gemini-embedding-001`: one request per search, as with the RAG service.
2. At the same time the server instance reads `web/research-index/`, once in its life.
3. [research-index.ts](../web/lib/ai/research-index.ts) takes the 10 nearest passages by cosine similarity and the 10 best by BM25, and joins them by weighted reciprocal rank (0.5 each).

This is the ranking of the Python service in [`rag/`](../rag/README.md), with the settings the deployed one ran with. Passage ids, titles, sources, snippets and scores are the same too. A search that fails is reported to the user as before; it never falls back to a weaker search.

| File | Content |
|---|---|
| `passages.json.gz` | Text of 4,112 passages from 229 works, and the word list for BM25 |
| `vectors.bin` | One vector of 768 values per passage, as 16-bit integers |
| `titles.json` | The title the coach shows for each work; `--titles` writes only this file and `links.json` |
| `links.json` | Where each work can be read, from `rag/data/credits.json`; the coach's sources open it |
| `SOURCES.md` | Title, authors, link and licence of every work, and the works left out |

This repository is public. By default the 21 works (349 passages) whose licence forbids commercial use or changed versions are therefore not shipped. Titles, authors and licences come from the publishers' records in PubMed Central or Crossref, stored in [`credits.json`](../rag/data/credits.json).

## Changing the knowledge base

Give a new work its `pmcid` or `doi` in `rag/data/sources.yaml` (harvested works have one) and its file name in `cloud_keep.txt`, and run [`rag/scripts/fetch_credits.py`](../rag/scripts/fetch_credits.py). The id must be that of the very edition the text comes from. The script compares the licence with the one at Crossref; when they differ it records the stricter one, which keeps the work out of the index, and ends with an error. Ingest into Supabase with [`rag/scripts/ingest_seed_kb.py`](../rag/scripts/ingest_seed_kb.py), then from `web/`:

```sh
node --env-file=.env.local scripts/build-research-index.mjs --download <file outside the repository>.jsonl
npx vitest run lib/ai/__tests__/research-index.test.ts
```

The download only reads. The build uses the stored vectors and calls no model; it stops when a work has no credit. Each new index adds about 11 MB to the git history, so collect changes before rebuilding.

A work with no use for this app is named, with the reason, in [`index_exclude.json`](../rag/data/index_exclude.json): it stays in the database and is not shipped. Leave out only what is clearly off topic, and nothing that a question in `golden_dataset_en.json` expects.

Prepared and not yet in the index: [the batch of December 24, 2026](./kb-batch-2026-12-24.md).

## Compared with the RAG service (December 22, 2026)

40 of the then 73 questions in [`golden_dataset_en.json`](../rag/eval/golden_dataset_en.json), 37 of them in scope, were embedded once and the vectors used for both sides. The old side is the service's own code reading the production database. For the one question also asked of the deployed service, the order was identical.

| First passages | Measure | RAG service | Same 250 works | Shipped, 229 works |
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

## Switching over and back

The search in the app is the default, so merging it switches over. It needs `GOOGLE_AI_STUDIO_API_KEY`, which the app already has.

To go back, set `RESEARCH_BACKEND=service` in Vercel and redeploy; `RAG_SERVICE_URL` and `RAG_API_KEY` are used as before. On its present free host this brings the old problem back: nothing keeps the service awake any more, and even awake it needed 8.4 to 8.8 s, longer than the coach waits, so most searches would fail. Going back is useful with a faster host, or together with a revert of the change that removed the wake-up.

The service holds no data of its own: passages and vectors are in the Supabase table `rag_kb_chunks`, code and settings in this repository, and its Redis cache only repeats earlier results. Once the search in the app works in production, the service can be suspended. Keep the Supabase table: the index is built from it.
