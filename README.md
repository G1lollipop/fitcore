# FitCore

**Log a meal and a workout in one sentence.** FitCore turns “I ate two eggs and ran for 20 minutes” into separate entries, updates daily totals and lets you correct the result. A meal photo can also start a food log. The read-only coach answers questions using personal context and retrieved sources.

[Run the interactive demo](https://fitcore-web-eight.vercel.app/quick-log-demo.html) · [Try the live app](https://fitcore-web-eight.vercel.app/) · [Evaluation results](#evaluation-snapshot) · [Local setup](./DEVELOPMENT.md)

[![FitCore interactive walkthrough showing a sample nutrition dashboard and how Quick Log handles a request](./docs/quick-log-demo.png)](https://fitcore-web-eight.vercel.app/quick-log-demo.html)

**Interactive demo** · Choose a sample, inspect the result and retry the same request. The simulation uses fixed examples and keeps all changes in memory. You can also [download the HTML file](https://github.com/G1lollipop/fitcore/raw/refs/heads/main/web/public/quick-log-demo.html) and open it offline. [Demo guide and implementation links](./docs/demo.md)

**Live app** · Select **Try the demo** on the sign-in page. Guest accounts start with a week of sample data, have limited AI usage and expire after three days.

## How it works

- **Quick Log** — [Gemini splits the sentence](./web/lib/ai/quick-log-parser.ts) into foods and workouts. Each food gets an eight-second budget by default for a Qwen estimate. A timeout or transient failure keeps Gemini’s validated estimate. [One database transaction](./web/supabase/migrations/20261015140111_quick_log_atomic_idempotency.sql) saves the entries and totals together. Retrying the same request ID and input returns the original result.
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

The [Next.js and TypeScript frontend](./web/README.md) uses Supabase Auth. Server actions resolve the user before reading or writing data. The [chat route](./web/app/api/ai/chat/route.ts) streams responses and can query the [Python and FastAPI retrieval service](./rag/README.md). Retrieval combines vector search with BM25 and supports optional reranking. See [reranker training and hard-negative mining](./rag/training/) and [retrieval evaluation](./rag/eval/README.md).

## Evaluation snapshot

| Engineering question | Observed result | Scope and evidence |
| --- | --- | --- |
| Can the parser recognize when to save nothing? | False saves fell from **4/7 to 0/7**. The revised parser missed **0/6** genuine entries and made **0/3** mixed-input errors. | [16 author-written cases](./docs/quick-log-eval.md), one run per input per version, fixed Gemini 3.5 Flash-Lite with failover disabled. |
| Does selecting a USDA entry improve calorie estimates? | The v2 pipeline with fallback put **136/156 (87.2%)** estimates in the reference range versus **61/156 (39.1%)** for v1. The paired gain was **48.1 percentage points** (95% CI 39.1–57.1). | [Pre-registered held-out evaluation](./nutrition/eval/results/r6-5-test.md). This compares complete approaches. Both the model and the computation changed. |
| How much does prompt reuse affect a speed benchmark? | Median throughput with vLLM prefix caching on was **63.58 requests/s** versus **7.28** off, a ratio of **8.73×**. | [Six timed passes](./nutrition/eval/results/r8-cache-study.md#check-the-headline-arithmetic-yourself), batch size 32, 143 repeated prompts, one L40S per condition. Performance on new requests remains open. |

The [inference case study](./nutrition/eval/results/r8-systems-review.md) explains the model trade-off, a failed benchmark and the cache control. The [evaluation guide](./docs/evaluation.md) covers test isolation, retrieval, answer quality and agent routing.

## Production and research boundary

Quick Log defaults to **v1**, a fine-tuned Qwen2.5-3B endpoint on Modal. In the [v2 pipeline](./nutrition/README.md), untuned Gemma 4 E4B selects a food and portion from retrieved USDA candidates. Code computes grams and nutrients, with Gemini available for unresolved phrases. The [v2 serving guide](./nutrition/serve/README.md) covers the opt-in endpoint, live checks and rollback.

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
