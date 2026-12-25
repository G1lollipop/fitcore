# Development guide

Setup, settings, tests and deployment. For the code itself, see the [web app guide](./web/README.md) and the code map in [AGENTS.md](./AGENTS.md).

**Only `web/` runs in production.** `rag/` and `nutrition/` are for work on the knowledge base and for model research.

## Set up the app

You need Node.js 24 (the version in [`.nvmrc`](./.nvmrc); `nvm use` or `fnm use` picks it up), npm, a Supabase project and a Google AI Studio key. The tables of a new Supabase project need [some manual work](./docs/supabase-operations.md).

Windows PowerShell:

```powershell
cd web
if (-not (Test-Path .env.local)) { Copy-Item .env.local.example .env.local }
npm ci
# Fill in .env.local before starting the app.
npm run dev
```

macOS and Linux:

```sh
cd web
cp -n .env.local.example .env.local
npm ci
# Fill in .env.local before starting the app.
npm run dev
```

Open `http://localhost:3000`.

## Environment variables

[`web/.env.local.example`](./web/.env.local.example) is the template. Never commit a real `.env` or `.env.local`.

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Sign-in and the cookie session in the browser. The key is the publishable one (`sb_publishable_...`), which is public. |
| `SUPABASE_SERVICE_ROLE_KEY` | Secret key (`sb_secret_...`) for data access on the server. It bypasses row level security and must never reach the browser. |
| `GOOGLE_AI_STUDIO_API_KEY` | All AI features: logging, photos, plans, the coach and its research search. |
| `GUEST_AI_LIMIT`, `GUEST_AI_DAILY_LIMIT` | AI actions for one guest, and for all guests together in a rolling 24 hours. Defaults: 5 and 25. Production allows 100 for all guests since December 23, 2026. Signed-up users are not limited. |
| `AI_CHAT_MODEL`, `AI_FAST_MODEL`, `GEMINI_VISION_MODEL` | Optional: a model to try first. |
| `OPENAI_API_KEY`, `OPENAI_BASE_URL` | Optional: another OpenAI-compatible provider for text. |
| `RESEARCH_BACKEND` | Leave it unset. `service` makes the coach ask the [Python service](#the-python-rag-service) instead of the index in the app. |
| `RAG_SERVICE_URL`, `RAG_API_KEY` | Used only with `RESEARCH_BACKEND=service`. The key is optional and must be the same on both servers. |

A research search is given up after 8 seconds (`RESEARCH_WAIT_MS` in the code; no setting changes it).

## How the parts connect

- **Data:** the browser uses Supabase for sign-in only. All reads and writes go through server actions.
- **Quick Log:** one Gemini request splits the sentence and estimates each food. It never calls Modal.
- **Meal photos:** `parseFoodFromPhoto` makes one Gemini vision call.
- **Coach:** streams from `/api/ai/chat`, reads the user's log, and searches [the index in `web/research-index/`](./docs/research-index.md). It cannot write.
- **Dates:** the app day is in `America/Chicago`. Use `web/lib/utils/date.ts`, never the clock of the machine.

## Model fallback

Google calls try these models in order: `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.6-flash`.

- **When it moves on:** the model is out of quota, unavailable or too slow. Any other error stops the call. A streamed answer never changes model once text is visible.
- **Time:** 30 seconds for one model and 75 in all; for a plan, 60 and 120. Two have shorter limits: Quick Log, with [8 seconds and 25 in all](./web/lib/ai/quick-log-parser.ts), and [the coach](./web/lib/ai/coach-limits.ts). `gemini-3.1-flash-lite` gets only the time that leaves the next model a whole attempt, and is passed over when that is none.
- **Last resort:** Quick Log and new meal photos then ask `gemma-4-26b-a4b-it`, with one more try after a 503, inside the same total time. A photo it read is always checked by the user before it is saved.
- **No fallback:** another provider set with `OPENAI_BASE_URL`, and the embeddings for the research search.

The code is in [`model.ts`](./web/lib/ai/model.ts), [`chat-completion.ts`](./web/lib/ai/chat-completion.ts) and [`gemini-client.ts`](./web/lib/ai/gemini-client.ts). The Python service has the same order of Gemini models in [`llm_routing.py`](./rag/app/infra/llm_routing.py).

## Tests

From `web/`, as Web CI runs them:

```sh
npm run lint
npm run typecheck
npx vitest run --exclude=lib/ai/eval/__tests__/quick-log-scoring.test.ts
npm run test:db    # a temporary PostgreSQL; needs no keys
npm run build
```

**Why one test is left out:** it reads the file with all Quick Log cases, also the frozen ones. Plain `npm test` and `npm run eval:quicklog -- --subset` read that file too, so avoid them while those cases must stay unseen.

Evaluations are separate and are started by hand. Those that ask a model spend Gemini quota. See the [evaluation guide](./docs/evaluation.md).

The checks for the other folders are in [`rag/README.md`](./rag/README.md#tests-and-evaluation) and [`nutrition/README.md`](./nutrition/README.md#tests-and-lint).

## Deployment

Vercel builds the app, with `web` as the root directory. Set the variables from `web/.env.local.example` there.

Before you change the database, read [Supabase operations](./docs/supabase-operations.md). The migration files cannot build the database from zero, and some old ones delete data. Do not run a blanket `db push`, and do not replay old migrations.

## The Python RAG service

The coach used this service before its search moved into the app. **The live app does not call it, and its host on Render is suspended.** The knowledge base, its ingestion and the retrieval evaluation are still in `rag/`.

- **Setup, settings and tests:** [`rag/README.md`](./rag/README.md). The template for the settings is [`rag/.env.example`](./rag/.env.example).
- **To use it locally:** start it on port 8000, then start the app with `RESEARCH_BACKEND=service`. `http://127.0.0.1:8000/v1/health` should answer.
- **To use it in production again:** see [Switching over and back](./docs/research-index.md#switching-over-and-back). [`render.yaml`](./render.yaml) describes the old deployment.

### API

| Method | Path | Use |
| --- | --- | --- |
| GET | `/v1/health`, `/api/health` | Health check |
| POST | `/v1/retrieve` | Search only. The one path the web app can call. |
| POST | `/v1/chat`, `/v1/chat/stream` | Search and a written answer. Used by the RAG evaluations, not by the app. |
| POST | `/api/chat` | Old wrapper around the chat |

The schemas in `rag/app/schemas/` are **LOCKED**: change them only together with the web app. `/v1/retrieve` takes and returns:

```json
{ "query": "how to build muscle", "topK": 5 }
```

```json
{
  "chunks": [
    { "id": "...", "title": "...", "source": "...", "snippet": "...", "content": "...", "score": 0.83 }
  ]
}
```

`snippet` is the first 180 characters. `content` is the whole passage, which the model reads; without it the app uses `snippet`. `sessionId` and `userContext` are accepted and ignored.

### Reproduce the RAG CI environment

On Linux x86-64 with Python 3.11.18, in a new virtual environment, from `rag/`:

```sh
python -m pip install pip==26.3.1
python -m pip install -r requirements-dev.txt -c constraints-dev.txt
python -m pip check
python -m pytest -q
```

How to refresh the locks is in [Dependency updates](./docs/dependency-updates.md#rag-dependency-locks).

## Problems

| What you see | What to check |
| --- | --- |
| Sign-in returns to onboarding again and again | The callback URLs in Supabase Auth, and that the account has a `user_settings` row |
| Quick Log or a meal photo fails | The Gemini key and its quota. Quick Log saves nothing when a food has no usable estimate. |
| `/v1/retrieve` answers 401 | `RAG_API_KEY` must be the same on both servers. |
| The local service finds nothing | Ingestion has finished, and the vector size matches `EMBEDDING_DIM` |
| The RAG HTTP evaluation answers 401 | It sends no `X-API-Key`. Run the service without a key. |
