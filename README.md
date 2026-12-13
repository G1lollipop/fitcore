# FitCore

FitCore is a mobile-first, AI-logging-first fitness app. A meal photo or one sentence turns food into a structured log. A sentence can also log a workout. An evidence-grounded coach answers fitness questions using personal context and cited knowledge sources.

**Live demo:** [fitcore-web-eight.vercel.app](https://fitcore-web-eight.vercel.app/) — select **Try the demo** on the sign-in page for a guest account seeded with a week of sample data. Guest accounts have a small AI allowance and are deleted after three days.

**For engineering reviewers:** the [evaluation evidence map](./docs/evaluation.md) covers Quick Log, write integrity, RAG and agent evaluation. The [nutrition v2 inference case study](./nutrition/eval/results/r8-systems-review.md) is a research benchmark, not deployed, and includes a [calculator check of its headline ratio](./nutrition/eval/results/r8-cache-study.md#check-the-headline-arithmetic-yourself).

## How it works

- **Quick Log:** Gemini parses natural language into food and workout entries. Meal photos go through a vision model. For foods, a nutrition service estimates nutrients. A validated Gemini estimate remains available if that service is slow or temporarily unavailable.
- **AI coach:** a server-side agent can read personal context and retrieve cited evidence. It is a read-only surface. Logging stays on the home screen.
- **Mobile-first interaction:** the Today view puts logging first, while Record combines nutrition and training history. Secondary detail opens behind taps instead of extending the main page scroll.

## Architecture

```mermaid
flowchart LR
    Browser["Next.js app"] -->|"web/app/auth-form.tsx · sign-in"| Auth[("Supabase Auth")]
    Browser -->|"business data"| Actions["Server Actions"]
    Browser --> Chat["AI chat API · SSE"]
    Actions --> DB[("Supabase · business data")]
    Actions --> Gemini["Gemini · log parsing / vision"]
    Actions --> Qwen["Modal · Qwen2.5-3B nutrition"]
    Chat --> Context["Personal context · Supabase"]
    Chat --> Agent["Gemini agent"]
    Agent --> RAG["FastAPI RAG service"]
    RAG --> Retrieval["Vector search + BM25 fusion"]
    Retrieval --> KB[("Chroma or Supabase pgvector")]
    KBSeed["Curated knowledge sources"] --> Ingest["Chunk + embed ingestion"]
    Ingest --> KB
```

The browser signs in directly with Supabase Auth through `web/app/auth-form.tsx`. Business-data reads and writes run through server-side actions. The coach retrieves relevant chunks through the RAG service, which combines vector search with BM25 and can optionally rerank results. `rag/training/` contains reranker training work and a hard-negative mining script. RAG evaluation methods are documented in [`rag/eval/README.md`](./rag/eval/README.md).

## Evaluation snapshot

> **Evaluation overview for engineers:** see [`docs/evaluation.md`](./docs/evaluation.md) for the full evidence map (Quick Log, nutrition fallback, database integrity, RAG retrieval/reranking, faithfulness, abstention, and agent tool selection).

The Quick Log parser's small intent evaluation used a fixed `gemini-3.5-flash-lite` model with failover disabled, across 16 fresh inputs and one run per input per arm. The revised parser had **0 false saves in 7 non-log cases**, **0 missed entries in 6 genuine-log cases**, and **0 errors in 3 mixed cases**. The aggregate and method are documented in [the Quick Log evaluation notes](./docs/quick-log-eval.md).

This was a small, human-authored sample with one run per case. The same author wrote the prompt and cases, and the fixed-model setup does not exercise production failover.

**Nutrition v2 research benchmark (not deployed):**
- **Benchmarked step:** the v2 pipeline's LLM step, which picks the matching USDA food, served with vLLM.
- **Model comparison:** untuned Gemma 4 E4B was in range on 104 of 138 dev phrases, against 89 for Gemma 4 E2B. That made E4B the research quality reference.
- **Prefix-caching control (pre-registered):** E4B ran on one NVIDIA L40S per condition, with the same 143 prompts repeated. At batch size 32, throughput was 8.7× higher with vLLM prefix caching ON than OFF (63.6 vs 7.3 requests/s).

This is a repeated-prompt benchmark, not a latency, cache-hit-rate or production measurement. See the [case study](./nutrition/eval/results/r8-systems-review.md) and its [calculator check](./nutrition/eval/results/r8-cache-study.md#check-the-headline-arithmetic-yourself).

## Production and research boundary

The deployed app uses the **v1 Modal Qwen2.5-3B nutrition endpoint**. [`nutrition/`](./nutrition/README.md) is a separate, in-progress v2 research track with USDA-labeled data, an evaluation harness, Modal training, and vLLM serving. The v2 pipeline, its model choices and its benchmark settings are research results; none of them is deployed. RAG grounds answers in ingested sources and embeddings.

## Reproduction and write integrity

- **Local parser replay and database checks:** from `web/`, run `npm ci` to install dependencies, then `npm run eval:quicklog -- --subset` to replay recorded Quick Log cases without model API calls, and `npm run test:db` to run transactional checks against an embedded temporary PostgreSQL instance. The database check does not require Supabase credentials. The replay is a local diagnostic: it reads the combined `quick-log-cases.json` file before filtering by split, so it is not isolated from frozen splits and is deferred from CI ([details](./docs/evaluation.md#evidence-types--boundaries)).
- **RAG evaluation and ingestion:** see [`rag/README.md`](./rag/README.md) and [`rag/eval/README.md`](./rag/eval/README.md) for the service setup, source ingestion, and evaluation entry points.
- **Idempotent writes:** Quick Log commits segments and daily totals in one database RPC keyed by a request ID. Completed training sessions use a transactional RPC with request IDs and revision checks, so retries cannot silently replace a newer session.
- **Database limits:** recorded model replay does not recreate database state, and the repository cannot rebuild the hosted production database from zero. Do not replay migration history against a deployed database. Follow [Supabase operations](./docs/supabase-operations.md) for migration handling.

## Project guides

- [`DEVELOPMENT.md`](./DEVELOPMENT.md) — architecture, setup, environment, API contracts, and troubleshooting.
- [`web/README.md`](./web/README.md) — frontend structure and commands.
- [`rag/README.md`](./rag/README.md) — retrieval service and reproducibility.
- [`nutrition/README.md`](./nutrition/README.md) — v2 research track entry point.
- [`docs/README.md`](./docs/README.md) — documentation index.
