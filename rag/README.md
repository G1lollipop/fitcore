# FitCore RAG service

The RAG service is a FastAPI retrieval backend for the read-only coach. The current web app calls only `POST /v1/retrieve`. The former standalone Knowledge page is retired. `/v1/chat` and `/v1/chat/stream` remain service endpoints for other integrations and evaluation, not current frontend routes.

## Retrieval and corpus

The ingestion pipeline creates Gemini embeddings and indexes them in Chroma or Supabase pgvector. Retrieval combines vector search with BM25. A CrossEncoder reranker is optional.

The current loader matches `data/auto_*.txt` only. Git tracks 17 such corpus files and no `kb_*.txt` files. `sources.yaml` and `cloud_keep.txt` describe source selection. `scripts/fetch_sources.py` and `scripts/harvest_kb.py` fetch and build harvested material. New harvest outputs are generated locally and are not automatically committed. Refresh the Chroma or pgvector index after changing the tracked corpus.

Reranker training helpers live under `training/`. They include a hard-negative mining script. The script is a workflow entry point, not a packaged hard-negative dataset.

## API and integration

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/v1/health` | Health check |
| POST | `/v1/retrieve` | Retrieval only. Used by the current web coach. |
| POST | `/v1/chat` | Retrieval plus generated answer for service clients. |
| POST | `/v1/chat/stream` | Streaming RAG answer for service clients. |

The web client has a fixed **30-second** timeout for RAG requests. If API-key authentication is enabled, set the optional `RAG_API_KEY` to the same value in the web and RAG environments. Never publish the key.

## Local development

Use Python 3.11. Keep production (`requirements-prod.txt`), development/test (`requirements-dev.txt`), and reranker training (`requirements-train.txt`) dependencies separate so the production image stays slim without `torch` or `sentence-transformers`.

### Windows (PowerShell)

```powershell
cd rag
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
# Set GOOGLE_AI_STUDIO_API_KEY in the ignored .env file.
.\.venv\Scripts\python.exe scripts/ingest_seed_kb.py
.\.venv\Scripts\python.exe -m uvicorn backend_api:app --host 127.0.0.1 --port 8000
```

### Linux / macOS

```sh
cd rag
python3.11 -m venv .venv
./.venv/bin/python -m pip install -r requirements-dev.txt
cp -n .env.example .env
# Set GOOGLE_AI_STUDIO_API_KEY in the ignored .env file.
./.venv/bin/python scripts/ingest_seed_kb.py
./.venv/bin/python -m uvicorn backend_api:app --host 127.0.0.1 --port 8000
```

### Reproducible Linux dependency locks

Do not generate production pins with `pip freeze` from a Windows or macOS `.venv`. To resolve and verify Python 3.11 `linux/amd64` constraints against the exact `python:3.11-slim` Docker target and build prerequisites, run from `rag/` with Docker running:

```sh
bash scripts/lock_deps.sh
```

The script stages only `requirements-prod.txt` and `requirements-dev.txt` in a clean temporary directory (never mounting `rag/` writable or exposing local `.env` files), installs `build-essential`, runs `pip-compile` inside a `--platform linux/amd64` `python:3.11-slim` container to produce `constraints-prod.txt` and `constraints-dev.txt`, verifies `torch`, `sentence-transformers`, and `accelerate` are absent from `constraints-prod.txt`, and checks both clean isolated venv installs with `pip check` before publishing either constraints file. Prior outputs are preserved if verification fails. Once generated and verified, pass `-c constraints-prod.txt` in `Dockerfile` and `-c constraints-dev.txt` in CI.

For a local Chroma run, Supabase credentials are not needed. For pgvector, configure the Supabase URL and service-role key in the local environment. Keep secrets out of source control.

Important settings:

| Setting | Use |
|---|---|
| `GOOGLE_AI_STUDIO_API_KEY` | Gemini embeddings and RAG generation |
| `VECTOR_BACKEND` | `chroma` for local storage or `supabase` for pgvector |
| `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` | Required for the Supabase vector backend |
| `EMBEDDING_DIM` | Vector size, default 768. It must match the pgvector schema. |
| `RERANKER_ENABLED` | Optional CrossEncoder reranking. Enable only where its model dependencies are installed. |
| `RAG_API_KEY` | Optional request authentication. If enabled, pair it with the same value in the web environment. |

## Tests and evaluation

From `rag/`, run the backend checks with the virtualenv:

```powershell
.\.venv\Scripts\python.exe -m pytest
.\.venv\Scripts\ruff.exe check .
```

### Historical snapshot

The previous web README recorded these aggregate evaluation values:

| Metric | Recorded value |
|---|---:|
| Average relevance | 1.000 |
| Average completeness | 0.853 |
| Average accuracy | 1.000 |
| Average latency | 17,586 ms |
| Average citations | 3.0 |

The original report and its environment are not confirmed here. Model, corpus, backend, run date, and configuration are unverified. Keep this as a historical note, not a current baseline or reproducible benchmark.

### HTTP evaluation limits

See [`eval/README.md`](./eval/README.md) for the procedure. The HTTP evaluation exercises a running service and depends on network calls to the configured model provider. Scores can vary with model output, routing, provider availability, rate limits, corpus version, and service configuration. The evaluator currently does not send an `X-API-Key` header, so it cannot test a service configured to require `RAG_API_KEY`. Treat a report as a scoped run, not a deterministic offline benchmark.

## Database operations

The Supabase migration history is incremental and is not a supported empty-database replay that reconstructs the hosted production project. Do not replay migration history against a deployed database. Follow [Supabase operations](../docs/supabase-operations.md) before applying database changes.

## Further reading

- [Development guide](../DEVELOPMENT.md)
- [Web app guide](../web/README.md)
- [Documentation index](../docs/README.md)
- [RAG evaluation notes](./eval/README.md)
