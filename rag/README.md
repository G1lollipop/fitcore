# FitCore knowledge base

Python scripts that collect, ingest and evaluate the works behind the coach, and train a reranker. **The app calls none of them.** Its search runs over a [prebuilt index of this knowledge base](../docs/research-index.md).

Until December 23, 2026, a Python web service in this folder answered the coach's searches. It is no longer on `main`; the last commit that has it is tagged [`python-service-last`](https://github.com/G1lollipop/fitcore/tree/python-service-last).

## What is where

| Folder | Content |
|---|---|
| `scripts/` | Fetch, choose and ingest works; the [experiments](../docs/rag-results.md) with embeddings, chunks and rerankers |
| `data/` | The tracked texts, the lists of works, their credits and licences |
| `eval/` | [Evaluation of the search](./eval/README.md) and its questions |
| `training/` | Reranker training: pairs, hard negatives, fine-tuning |
| `notebooks/` | Embedding with the 4B model on a free GPU |
| `app/` | What those share: settings, embeddings, model order, ingestion, and the search (`services/rag_service.py`) |
| `supabase/` | The first migration of the knowledge base's table. [Do not run it on the hosted database](../docs/supabase-operations.md#the-ledger). |

The ingestion pipeline creates Gemini embeddings and stores them in Chroma or Supabase pgvector. The search combines vectors with BM25. A CrossEncoder reranker is optional.

The current loader matches `data/auto_*.txt` only. Git tracks 29 such corpus files and no `kb_*.txt` files. `sources.yaml` and `cloud_keep.txt` describe source selection. `scripts/fetch_sources.py` and `scripts/harvest_kb.py` fetch and build harvested material. New harvest outputs are generated locally and are not automatically committed. Refresh the Chroma or pgvector index after changing the tracked corpus.

Reranker training helpers live under `training/`. They include a hard-negative mining script. The script is a workflow entry point, not a packaged hard-negative dataset.

## Local development

Use Python 3.11.

### Windows (PowerShell)

```powershell
cd rag
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
# Set GOOGLE_AI_STUDIO_API_KEY in the ignored .env file.
.\.venv\Scripts\python.exe scripts/ingest_seed_kb.py
```

### Linux / macOS

```sh
cd rag
python3.11 -m venv .venv
./.venv/bin/python -m pip install -r requirements.txt
cp -n .env.example .env
# Set GOOGLE_AI_STUDIO_API_KEY in the ignored .env file.
./.venv/bin/python scripts/ingest_seed_kb.py
```

`requirements.txt` states what the scripts need. On Linux x86-64, add `-c constraints.txt` to get the exact versions that CI tests; how to refresh them is in [Dependency updates](../docs/dependency-updates.md#rag-dependency-lock). Reranking and its training also need `requirements-train.txt`.

For a local Chroma run, Supabase credentials are not needed. For pgvector, configure the Supabase URL and secret key in the local environment. Keep secrets out of source control.

Important settings:

| Setting | Use |
|---|---|
| `GOOGLE_AI_STUDIO_API_KEY` | Gemini embeddings, training questions and the optional judge |
| `VECTOR_BACKEND` | `chroma` for local storage or `supabase` for pgvector |
| `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` | Required for the Supabase vector backend. The key is the secret key (`sb_secret_...`). |
| `EMBEDDING_DIM` | Vector size, default 768. It must match the pgvector schema. |
| `RERANKER_ENABLED` | Optional CrossEncoder reranking. Enable only where its model dependencies are installed. |

## Tests

From `rag/`, with the virtualenv:

```powershell
.\.venv\Scripts\python.exe -m pytest
.\.venv\Scripts\ruff.exe check .
.\.venv\Scripts\ruff.exe format --check .
```

No test calls a model or the hosted database.

## Database operations

The Supabase migration history is incremental and is not a supported empty-database replay that reconstructs the hosted production project. Do not replay migration history against a deployed database. Follow [Supabase operations](../docs/supabase-operations.md) before applying database changes.

## Further reading

- [Development guide](../DEVELOPMENT.md)
- [Web app guide](../web/README.md)
- [Documentation index](../docs/README.md)
- [RAG evaluation notes](./eval/README.md)
