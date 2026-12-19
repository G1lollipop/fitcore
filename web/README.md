# FitCore web

The web app is a mobile-first Next.js application. Today prioritizes AI logging; Record combines nutrition and training history. The coach is a read-only, evidence-grounded assistant.

[Live guest app](https://fitcore-web-eight.vercel.app/) · [Quick Log walkthrough](../docs/demo.md)

Open [`public/quick-log-demo.html`](./public/quick-log-demo.html) directly in a browser or visit `/quick-log-demo.html` on a running web server. The standalone page uses fixed samples, no credentials and no database. The live app uses [anonymous sign-in and sample data](./app/actions/demo.ts).

## Application flow

```mermaid
flowchart LR
    Browser["Next.js app"] -->|"sign-in via auth-form.tsx"| Auth[("Supabase Auth")]
    Browser -->|"business data"| Actions["Server Actions"]
    Browser -->|"chat · SSE"| Chat["/api/ai/chat"]
    Actions --> Data[("Supabase business data")]
    Actions --> QuickLog["Quick Log · Gemini"]
    Actions --> Photo["Meal photo action · Gemini vision"]
    QuickLog --> Nutrition["Modal · Gemma 4 E4B + USDA"]
    Chat --> Context["Personal context · Supabase"]
    Chat --> Agent["Read-only coach agent"]
    Agent --> Retrieve["RAG service · /v1/retrieve"]
    Retrieve --> KB[("Chroma or Supabase pgvector")]
```

The sign-in form connects to Supabase Auth in the browser. Business data reads and writes go through server actions, which resolve the signed-in user on the server. The meal-photo action parses food photos. It is separate from Quick Log, which accepts natural-language food and workout entries.

The coach can read personal context and retrieve evidence. It cannot write logs or plans. The standalone Knowledge tab has been retired. The current frontend calls only the RAG service's `/v1/retrieve` endpoint. The service's `/v1/chat` and `/v1/chat/stream` endpoints are not used by the current frontend.

## Nutrition pipeline

Production Quick Log uses [nutrition v2](../nutrition/README.md). Gemini structures the input and supplies backup estimates. The server calls the authenticated Modal endpoint in parallel for each food. On a timeout, transient error or explicit abstention, Quick Log can use a validated Gemini estimate. Meal photos use Gemini vision.

## Local development

Requires Node.js and npm. The frontend uses the repository's lockfile:

Copy `.env.local.example` to `.env.local` and configure Supabase, Gemini, and `RAG_SERVICE_URL` before starting. `NEXT_PUBLIC_SUPABASE_ANON_KEY` is the public Supabase Auth key. `SUPABASE_SERVICE_ROLE_KEY` and optional `RAG_API_KEY` are server-only values. If RAG authentication is enabled, the web server and RAG service must use the same `RAG_API_KEY`. Never expose either secret to the browser.

```sh
cd web
npm ci
npm run dev
```

Useful checks from `web/`:

```sh
npm test
npm run lint
npm run typecheck
npm run test:db
npm run eval:quicklog -- --subset
```

`npm run test:db` uses an embedded temporary PostgreSQL instance and does not require Supabase credentials. The Quick Log subset command replays recorded model outputs locally without making model API calls, reading the combined frozen cases file before filtering by split; `.github/workflows/web-ci.yml` excludes `lib/ai/eval/__tests__/quick-log-scoring.test.ts` for the same reason. See [evaluation boundaries](../docs/evaluation.md#evidence-types--boundaries) and [the evaluation notes](../docs/quick-log-eval.md) for scope and limitations.

## Operations

Quick Log uses v1 unless the server is configured for the [v2 nutrition endpoint](../nutrition/serve/README.md). Keep proxy credentials on the server. The standalone walkthrough always uses fixed v1 examples.

- The frontend deploys from the `web/` root directory on Vercel. The RAG service deploys independently from `rag/`. See the [development guide](../DEVELOPMENT.md).
- The web RAG client has a fixed **30-second** request timeout. If `RAG_API_KEY` is enabled, configure the same value on the Next.js server and RAG server.
- Supabase migrations are incremental operational changes. An empty database is not a supported way to replay the migration history into a production-equivalent project. Do not replay migration history against a deployed database. Follow [Supabase operations](../docs/supabase-operations.md).

## Guides

- [RAG service](../rag/README.md)
- [Documentation index](../docs/README.md)
- [Supabase operations and migration guidance](../docs/supabase-operations.md)
