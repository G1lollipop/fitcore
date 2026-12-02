# FitCore — AI-Powered Fitness Coaching Platform

> A full-stack AI fitness coaching platform built on RAG + Agent Tool Calling. Mobile-first: every main page fits a single phone viewport; details open in full-screen sheets.

**Live Demo:** [fitcore-web-eight.vercel.app](https://fitcore-web-eight.vercel.app/)

---

## Architecture

```mermaid
flowchart TD
    User(["👤 User"])

    subgraph Frontend ["Frontend · Next.js 16 (Vercel)"]
        Widget["AI Chat Widget\nstreaming SSE consumer"]
        Route["POST /api/ai/chat\nReadableStream"]
        Agent["Agent Core\nTool Calling Loop"]
    end

    subgraph Tools ["Agent tool layer"]
        T2["query_knowledge_base\nchooses k; calls /v1/retrieve"]
        T3["get_user_stats\nreads Supabase user data"]
    end

    subgraph RAG ["RAG backend · FastAPI (Python)"]
        Retrieve["/v1/retrieve\nretrieval-only endpoint"]
        Chat["/v1/chat\nretrieval + generation"]
        Pipeline["Retrieval Pipeline"]
    end

    subgraph Pipeline ["Retrieval Pipeline"]
        Vec["vector retrieval\nGemini Embeddings\ngemini-embedding-001"]
        BM25["BM25 keyword retrieval"]
        Ensemble["Ensemble Retriever\nweights 50/50"]
        Rerank["CrossEncoder rerank\nbge-reranker-base"]
        Trim["dynamic trimming\nk ∈ {3, 5, 8}"]
    end

    subgraph Storage ["Storage layer"]
        Supabase[("Supabase\nPostgreSQL + pgvector")]
        Chroma[("Chroma\nlocal vector store")]
    end

    subgraph LLM ["LLM · Google Gemini"]
        GeminiPlan["gemini-3.5-flash-lite\nAgent planning"]
        GeminiAnswer["gemini-3.5-flash-lite\nStreaming generation"]
    end

    User -->|"send message"| Widget
    Widget -->|"SSE fetch"| Route
    Route --> Agent

    Agent -->|"Step 1: planning\ntool_choice=auto"| GeminiPlan
    GeminiPlan -->|"parallel tool_calls"| T2 & T3

    T2 --> Retrieve
    T3 --> Supabase

    Retrieve --> Vec & BM25
    Vec & BM25 --> Ensemble --> Rerank --> Trim
    Trim -->|"top-k chunks"| T2

    Vec <-->|"vector search"| Supabase
    Vec <-->|"vector search"| Chroma
    BM25 <-->|"full document set"| Supabase

    Agent -->|"Step 3: streaming generation"| GeminiAnswer
    GeminiAnswer -->|"token stream"| Route
    Route -->|"SSE data: {type:'token'}"| Widget
    Widget -->|"append in real time"| User
```

---

## Tech Stack

| Layer | Technology |
|---|---|
| **Frontend framework** | Next.js 16 · React 19 · TypeScript |
| **UI / styling** | Tailwind CSS 4 · Radix UI · shadcn/ui |
| **Authentication** | Supabase Auth (Google OAuth + email/password) |
| **Backend framework** | FastAPI · Uvicorn (Python) |
| **RAG framework** | LangChain 1.2 · LangChain Community |
| **Vector database** | Supabase pgvector (production) · Chroma (local) |
| **Embedding model** | Gemini gemini-embedding-001 (default 768 dims, tunable via EMBEDDING_DIM) |
| **Generation model** | Google Gemini (default `gemini-3.5-flash-lite`; falls over to `gemini-4-hydrogen`, `gemini-3.8-flash`, then `gemini-3.6-flash`, on quota errors, an unavailable model or a timeout) |
| **Nutrition parsing** | Fine-tuned Qwen2.5-3B (LoRA) on Modal serverless GPU estimates food nutrition. Quick Log uses Gemini to split food/workout input before calling Qwen for each food segment. |
| **Reranking** | HuggingFace CrossEncoder (bge-reranker-base) |
| **Database** | Supabase PostgreSQL |
| **Deployment** | Vercel (frontend) · Render Blueprint (RAG backend) |

For generation through Google's endpoint, FitCore tries `gemini-3.5-flash-lite` (500 free requests a day, against 20 for each of the others), then `gemini-4-hydrogen`, `gemini-3.8-flash` and `gemini-3.6-flash`. It moves to the next model when the current one is out of quota (HTTP 429 / `RESOURCE_EXHAUSTED`), unavailable (HTTP 503 / `UNAVAILABLE`), or too slow (no answer within the per-attempt time limit, or HTTP 504 / `DEADLINE_EXCEEDED`). It stops at once on anything else — invalid requests (400), authentication and permission errors (401 / 403), other server errors, network failures — and when the user cancels. Each model gets 30 seconds to answer (to start showing text, for a streamed reply) and a call gives up after 75 seconds in total (60 / 120 seconds for plan generation); the SDKs' own retries are switched off for these calls, because retrying the same model only delays the move to the next one. A streamed reply can only change model before any text is visible — empty chunks do not count — and never afterwards: if it then fails, the error is returned and the text already shown stands. Each call starts again from the first model; a fallback is not remembered. The same order and rules apply to meal-photo recognition (`GEMINI_VISION_MODEL`) and to the RAG service, including evaluation calls that use Gemini. A leftover `gemini-2.5-flash` (the old default) in `AI_CHAT_MODEL`, `AI_FAST_MODEL`, `GEMINI_VISION_MODEL`, `RAG_CHAT_MODEL` or `EVAL_JUDGE_MODEL` is ignored, so it cannot override the new default; any other model set there is tried first, followed by the standard order. These models run at fixed sampling settings, so `temperature` / `top_p` are not sent to them. Existing non-Google provider overrides remain available through `OPENAI_API_KEY` / `OPENAI_BASE_URL` on the web and `LLM_BASE_URL` for RAG; they use the one configured model, with no fallback. Because the four models share a Google project, project-wide quota exhaustion can affect every attempt. RAG embeddings remain `models/gemini-embedding-001` at the existing default of 768 dimensions and have no fallback. Text-food nutrition estimation uses the Modal Qwen2.5-3B service; in Quick Log, a food whose Qwen call misses its 8 s budget or fails transiently is saved with the estimate Gemini returned in the split reply.

---

## Key Features

### 🤖 Agent + Tool Calling
The AI coach is a conversational, read-only secondary surface. The LLM decides which tools to call (`lib/ai/agent-tools.ts`):

- `get_user_stats` — reads the user's nutrition / workout / goal data for today
- `query_knowledge_base` — calls the RAG retrieval endpoint for evidence-grounded fitness knowledge, with `k` (3 / 5 / 8) chosen by question complexity

Questions that need both personal numbers and general knowledge can use both tools in one planning pass. Food and workout logging use the home Quick Log and meal-photo actions; plan creation and editing live in the Home plan section.

### ⚡ Streaming output (SSE)
The API route returns a `ReadableStream`, and the Chat Widget appends tokens one by one, with a time-to-first-token under 1s.

### 📚 Hybrid retrieval RAG pipeline
```
vector retrieval (k=10)  +  BM25 keyword retrieval (k=10)
          ↓ Ensemble (50/50)
     CrossEncoder rerank
          ↓ dynamic trimming (k decided by the LLM)
       final context chunks
```

### 📊 RAG evaluation framework
A golden test set (`rag/eval/golden_dataset_en.json`) covering different difficulty levels and topics, evaluated with the LLM-as-Judge method:
- **Relevance** — whether the answer is on topic
- **Completeness** — whether it covers the key information
- **Accuracy** — whether the content matches professional knowledge

### 💾 Data tracking
- Daily calories / protein / carbs / fat / water logging (natural-language, meal-photo, and quick-log entry)
- AI-generated and hand-editable training plans (stored as a single JSON `structure`)
  - Plans are previewed before they are persisted, so users can iterate with the AI before applying changes
  - Day-level editing supports drag-to-reorder exercises and inline sets/reps/weight edits
- Record page pre-loads the last 7 days of nutrition + training and shows expandable trend charts
- Persisted multi-turn conversation history

---

## RAG Evaluation Results

> How to run: `cd rag && python eval/evaluate.py` (start the RAG backend first)

| Metric | Score |
|---|---|
| **Average relevance** | `1.000` |
| **Average completeness** | `0.853` |
| **Average accuracy** | `1.000` |
| **Average latency** | `17586 ms` |
| **Average number of citations** | `3.0` |

*After running the evaluation, fill the table above with the summary values from `eval/eval_report_*.json`.*

---

## Project Structure

```
Fitcore/
├── web/                            # Next.js frontend
│   ├── app/
│   │   ├── page.tsx                # single route; 2 tabs via state (Today / Record)
│   │   ├── api/ai/chat/route.ts    # SSE streaming AI endpoint
│   │   └── actions/                # 'use server' business actions (logs / plans / chat / settings)
│   ├── components/
│   │   ├── ai-chat/                # streaming AI coach widget (secondary surface)
│   │   ├── dashboard|nutrition|training|plans|log-form|knowledge|settings/
│   │   └── ui/                     # shadcn/ui base components
│   └── lib/
│       ├── ai/                     # agent.ts · agent-tools.ts · rag-client.ts · user-context.ts · nutrition-client.ts
│       └── plans/ metrics/ supabaseClient.ts database.types.ts
│
└── rag/                            # Python RAG backend (FastAPI + LangChain)
    ├── backend_api.py              # entry shim → re-exports app.main:app
    ├── app/
    │   ├── main.py                 # app factory + lifespan warmup
    │   ├── api/                    # health / retrieve / chat (+ /v1/chat/stream)
    │   ├── services/               # rag_service.py + retrieval/* (vector · BM25 · ensemble · rerank)
    │   ├── infra/                  # embeddings · cache · supabase pgvector
    │   └── schemas/                # LOCKED API contracts
    └── eval/
        ├── golden_dataset_en.json  # LLM-as-Judge evaluation test set
        └── evaluate.py             # evaluation script
```

---

## Quick Start

### Frontend

```bash
cd web
cp .env.local.example .env.local   # fill in Supabase / Gemini key / Modal nutrition URL
npm install
npm run dev
```

### RAG backend

```bash
cd rag
python -m venv .venv && .venv/Scripts/activate   # Windows (use source .venv/bin/activate on macOS/Linux)
cp .env.example .env               # fill in GOOGLE_AI_STUDIO_API_KEY, etc.
pip install -r requirements-dev.txt
python scripts/ingest_seed_kb.py   # first run: ingest the seed knowledge base
uvicorn backend_api:app --host 0.0.0.0 --port 8000
```

### Running the RAG evaluation

```bash
# after the backend is started:
cd rag
python eval/evaluate.py
# outputs eval/eval_report_<timestamp>.json
```

---

## Environment Variables

### Frontend (`web/.env.local`)

```env
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=   # public key, used by the cookie session client (sign-in/sign-up/Google OAuth)
SUPABASE_SERVICE_ROLE_KEY=   # server-side only (server actions + middleware), bypasses RLS, must never be exposed to the browser
GOOGLE_AI_STUDIO_API_KEY=    # a single Gemini key covers all AI features: chat / parsing / vision
# AI_CHAT_MODEL=        # leave unset: built-in order, gemini-3.5-flash-lite first
# AI_FAST_MODEL=
# GEMINI_VISION_MODEL=
RAG_SERVICE_URL=http://your-rag-server:8000
# Optional: point at another OpenAI-compatible provider (overrides the Gemini default when set)
# OPENAI_API_KEY=
# OPENAI_BASE_URL=
# Custom fine-tuned Qwen2.5-3B nutrition parsing API on Modal (replaces Gemini for food logging)
# NUTRITION_PARSE_API_URL=https://g1lollipop--fitcore-nutrition-api-analyze-meal.modal.run
```

### RAG backend (`rag/.env`)

```env
GOOGLE_AI_STUDIO_API_KEY=        # Gemini key (shared by chat + embedding)
RAG_CHAT_MODEL=gemini-3.5-flash-lite
EMBEDDING_MODEL=models/gemini-embedding-001
EMBEDDING_DIM=768                # must match the vector(N) in the Supabase migration
VECTOR_BACKEND=supabase          # or chroma
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
RERANKER_ENABLED=true
RERANKER_MODEL_NAME=             # HuggingFace model id, or leave empty to use a local path
EVAL_JUDGE_MODEL=gemini-3.5-flash-lite
```
