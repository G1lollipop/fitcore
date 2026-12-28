# AGENTS.md: the knowledge base (`rag/`)

Python scripts; the app does not call them. What is where is in the [guide](./README.md).

Dependencies are installed in the `rag/.venv` virtualenv; use that environment's interpreter, or activate it first:

```bash
cd rag
# Use the venv interpreter directly:
./.venv/bin/python -m pytest # run tests
./.venv/bin/ruff check . # lint
./.venv/bin/python scripts/ingest_seed_kb.py # ingest the seed knowledge base
```

See `rag/.env.example` for environment variables (at minimum `GOOGLE_AI_STUDIO_API_KEY`; `VECTOR_BACKEND` defaults to `chroma`, and the cloud setup using `supabase` requires `SUPABASE_*`).
