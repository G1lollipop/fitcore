# FitCore Development Guide

Use this guide for local setup and operations. See [web/README.md](web/README.md) for the product flow and [rag/README.md](rag/README.md) for RAG-specific details.

## Service boundaries

- The browser uses Supabase Auth with the public URL and publishable key for sign-in, OAuth, and its cookie session. Business data reads and writes go through Next.js Server Actions and the server-only service-role client. Its secret key bypasses RLS and must never reach the browser.
- Coach chat streams through Next.js at `/api/ai/chat`. The server-side Agent searches the index shipped in `web/research-index/` when it needs evidence ([how it works](docs/research-index.md)). With `RESEARCH_BACKEND=service` it calls RAG `/v1/retrieve` instead. RAG `/v1/chat` and `/v1/chat/stream` are standalone backend endpoints; the current frontend does not call them. The standalone Knowledge tab has been retired and evidence Q&A now lives in the coach.
- Meal photos are submitted through the `parseFoodFromPhoto` Server Action, which calls Gemini Vision.
- Gemini splits Quick Log entries and estimates each food's nutrition in the same request. If no Gemini model can answer, Quick Log and new meal photos ask an untuned Gemma 4 26B ([model fallback](#model-fallback)). Quick Log does not call Modal. The [nutrition models](./nutrition/README.md) are kept for research and evaluation.
- Guest AI defaults are 5 actions per guest and 25 actions across all guests in a rolling 24 hours. Production allows all guests together 100 since December 23, 2026 (`GUEST_AI_DAILY_LIMIT` in Vercel). Signed-up users are not limited.
- Calendar dates use `America/Chicago`; use `web/lib/utils/date.ts` rather than deriving log dates from the machine clock.

## Requirements and local setup

Requirements: Node.js 24 (the version in [`.nvmrc`](./.nvmrc), which Web CI also uses; `nvm use` or `fnm use` picks it up), npm, Python 3.11, Supabase credentials, and a Google AI Studio key for live AI features.

The coach's research works without the RAG service. Start RAG only to work on it, or before the frontend with `RESEARCH_BACKEND=service`. The local RAG vector-store default is Chroma.

Windows PowerShell:

~~~powershell
cd rag
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
~~~

Set `GOOGLE_AI_STUDIO_API_KEY` in the local `rag/.env`, then ingest the checked-in corpus and start the backend:

~~~powershell
.\.venv\Scripts\python.exe scripts/print_embedding_dim.py
.\.venv\Scripts\python.exe scripts/ingest_seed_kb.py
.\.venv\Scripts\python.exe -m uvicorn backend_api:app --host 127.0.0.1 --port 8000 --reload
~~~

On macOS/Linux, create the venv with `python3.11 -m venv .venv`, install with `.venv/bin/python -m pip install -r requirements-dev.txt`, and use `.venv/bin/python -m ...` for backend commands. Health check: `http://127.0.0.1:8000/v1/health`.

Frontend:

~~~powershell
cd web
if (-not (Test-Path .env.local)) { Copy-Item .env.local.example .env.local }
npm ci
# Fill in .env.local before starting the app.
npm run dev
~~~

On macOS/Linux use `cp -n .env.example .env` and `cp -n .env.local.example .env.local`. Fill in `.env.local` before starting the frontend. Open `http://localhost:3000`.

## Environment variables

The checked-in example files are templates. Keep real `.env` and `.env.local` files out of Git.

### Frontend: web/.env.local

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Browser Supabase Auth and cookie session. The key variable holds the publishable key (`sb_publishable_...`), which is public. |
| `SUPABASE_SERVICE_ROLE_KEY` | Secret key (`sb_secret_...`) for server-only business data access. Never expose it to the browser. |
| `GOOGLE_AI_STUDIO_API_KEY` | Gemini chat, parsing, and vision. |
| `RESEARCH_BACKEND` | Leave unset to search the index shipped with the app; `service` asks the RAG service. |
| `RAG_SERVICE_URL` | RAG backend URL, used only with `RESEARCH_BACKEND=service`; local default is `http://127.0.0.1:8000`. |
| `RAG_API_KEY` | Optional server-side key; when enabled, set the same value in rag/.env. |
| `GUEST_AI_LIMIT`, `GUEST_AI_DAILY_LIMIT` | Guest total and rolling 24-hour limits; defaults are 5 and 25. |
| `AI_CHAT_MODEL`, `AI_FAST_MODEL`, `GEMINI_VISION_MODEL` | Optional Gemini model overrides. |
| `OPENAI_API_KEY`, `OPENAI_BASE_URL` | Optional OpenAI-compatible web text-generation override. |

The research timeout is fixed at 8 seconds in code (`RESEARCH_WAIT_MS`); it has no environment override.

### RAG backend: rag/.env

| Variable | Purpose |
| --- | --- |
| `GOOGLE_AI_STUDIO_API_KEY` | Gemini generation and embeddings; `GEMINI_API_KEY` and legacy `DASHSCOPE_API_KEY` are also accepted. |
| `VECTOR_BACKEND` | Local default is `chroma`; `supabase` requires a verified pgvector schema. |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Required only for the Supabase vector backend. The key is the secret key (`sb_secret_...`). |
| `EMBEDDING_MODEL`, `EMBEDDING_DIM` | Defaults are `models/gemini-embedding-001` and 768; dimension must match the vector column. |
| `RAG_API_KEY` | Optional; protected routes require a matching `X-API-Key` header. |
| `RAG_CHAT_MODEL`, `LLM_BASE_URL` | Optional chat model and endpoint overrides. |
| `RERANKER_ENABLED` | Optional CrossEncoder reranking; disable on lightweight/cloud instances without dependencies and memory. |
| `CACHE_BACKEND` | Defaults to `memory`; `redis` requires Upstash credentials. |
| `EVAL_JUDGE_MODEL` | Optional judge model for the RAG HTTP evaluation. |

If enabling `RAG_API_KEY`, set the same secret on the web and RAG servers. Keep it server-side; do not use a `NEXT_PUBLIC_` name.

## RAG API contract

| Method | Path | Role |
| --- | --- | --- |
| GET | `/v1/health`, `/api/health` | Health check and compatibility alias |
| POST | `/v1/retrieve` | Retrieval only; used by the web app with `RESEARCH_BACKEND=service` |
| POST | `/v1/chat` | Retrieval plus generation; standalone/evaluation endpoint |
| POST | `/v1/chat/stream` | Standalone backend SSE endpoint; not used by the current frontend |
| POST | `/api/chat` | Legacy slim wrapper around backend chat |

The retrieve schemas under `rag/app/schemas/` are **LOCKED** and require front/back coordination to change. Current request and response shapes:

~~~json
{
  "query": "how to build muscle",
  "topK": 5
}
~~~

`sessionId` and `userContext` are still accepted, but retrieval ignores them and the web app does not send them.

~~~json
{
  "chunks": [
    {
      "id": "...",
      "title": "...",
      "source": "...",
      "snippet": "...",
      "content": "...",
      "score": 0.83
    }
  ]
}
~~~

`snippet` is the first 180 characters, for display. `content` is the whole passage, which the coach's model reads. It is optional: the web app uses `snippet` when an older service leaves it out.

## Model fallback

For Google generation, the default order is `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-4-hydrogen`, `gemini-3.8-flash`, then `gemini-3.6-flash`. Calls advance on quota exhaustion, service unavailability, or timeout; other errors stop the call. Streaming can switch models only before any text is visible. `gemini-3.1-flash-lite` gets only the time that leaves the next model a whole attempt, and is passed over when that is none. Normal calls allow 30 seconds per model attempt and 75 seconds total; plan generation allows 60 seconds per attempt and 120 seconds total. Configured non-Google providers use their configured model without this fallback. RAG embeddings have no fallback. Quick Log text and new meal photos have one more model at the end, `gemma-4-26b-a4b-it`: it gets one retry after a 503, inside the same total time, and a photo it read is always checked by the user before it is saved.

Routing and model defaults live in [web/lib/ai/model.ts](web/lib/ai/model.ts), [web/lib/ai/chat-completion.ts](web/lib/ai/chat-completion.ts), [web/lib/ai/gemini-client.ts](web/lib/ai/gemini-client.ts), and [rag/app/infra/llm_routing.py](rag/app/infra/llm_routing.py).

### Reproduce the RAG CI environment

The local setup above lets pip select packages for your operating system. To match CI on Linux x86-64, use Python 3.11.18 in a fresh virtual environment and run these commands from `rag/`.

```sh
python -m pip install pip==26.3.1
python -m pip install -r requirements-dev.txt -c constraints-dev.txt
python -m pip check
python -m pytest -q
```

The [production image](./rag/Dockerfile) uses the smaller production lock. See [dependency maintenance](./docs/dependency-updates.md#rag-dependency-locks) for how to refresh both files together.

## Verification

Run commands from the matching subproject. Evaluations that call AI services require their configured credentials.

Frontend:

~~~powershell
cd web
npm run lint
npm run typecheck
npx vitest run --exclude=lib/ai/eval/__tests__/quick-log-scoring.test.ts
npm run test:db
~~~

These test commands match Web CI. Run evaluations separately. Both unfiltered `npm test` and `npm run eval:quicklog -- --subset` load the combined frozen cases file, even when replay selects only a subset. Avoid both when those cases must stay sealed. The agent evaluation runs with `npm run eval:agent -- --live` (it spends Gemini quota) or `-- --dry-run`.

RAG backend on Windows:

~~~powershell
cd rag
.\.venv\Scripts\python.exe -m pytest
.\.venv\Scripts\ruff.exe check .
~~~

The RAG HTTP evaluation requires the backend running locally and a Gemini key for judging:

~~~powershell
cd rag
.\.venv\Scripts\python.exe eval/evaluate.py
~~~

This evaluator calls `/v1/chat` with an empty user context. It does not exercise the current web Agent, `/v1/retrieve`, personal-data tools, or frontend streaming. It also does not send `X-API-Key`; use an unauthenticated local backend. Its scores are not an end-to-end frontend result.

## Deployment

The frontend deploys to Vercel with project Root Directory set to `web`. Configure variables from `web/.env.local.example` in Vercel. The coach's research needs only `GOOGLE_AI_STUDIO_API_KEY`; `RAG_SERVICE_URL` matters only with `RESEARCH_BACKEND=service`. Keep the Supabase secret key and RAG keys server-side.

The RAG service is no longer needed in production ([switching over](docs/research-index.md#switching-over-and-back)). While it is kept, it deploys through the root `render.yaml` Blueprint, which sets `rootDir: rag`. Values marked `sync: false` (including API keys and database credentials) must be entered in the Render Dashboard. Keep cloud reranking disabled on memory-limited instances.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| RAG retrieval returns 401 | If API-key protection is enabled, the web and RAG services must use the same `RAG_API_KEY`. |
| Local RAG returns no chunks | Confirm ingestion completed, the selected vector backend is populated, and Supabase vector dimensions match `EMBEDDING_DIM`. |
| RAG HTTP evaluation returns 401 | The evaluator does not send `X-API-Key`; use an unauthenticated local service. |
| Login redirects to onboarding repeatedly | Confirm the Supabase Auth callback URLs and that the account has a `user_settings` row. |
| Meal-photo or Quick Log AI call fails | Check Gemini credentials and quota. Quick Log saves nothing when Gemini gives no usable estimate for a food. |

## Supabase migration safety

Before changing Supabase, read [docs/supabase-operations.md](docs/supabase-operations.md). Some schema was managed outside the migration ledger: an empty or missing ledger does not mean the database is empty. Do not run a blanket `db push` or replay historical migrations. Some old scripts are destructive, and the RAG bootstrap migration must not be reapplied over the hardened database. Reconcile the target schema and exact migration first.
