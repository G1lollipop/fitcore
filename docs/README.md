# Documentation index

## Project guides

- [Demo guide](./demo.md) — what to try in the live guest account, its limits, and how the README pictures were made.
- [Development guide](../DEVELOPMENT.md) — local setup, architecture, environment variables, API contracts, deployment, and troubleshooting.
- [Frontend guide](../web/README.md) — Next.js app structure and development commands.
- [Research index](./research-index.md) — how the coach searches the knowledge base inside the app, how it was compared with the RAG service, and how to switch.
- [RAG service guide](../rag/README.md) — retrieval service setup, ingestion, and evaluation entry points.
- [RAG reranker training](../rag/training/) — reranker training workflow with a hard-negative mining script ([recorded result](../rag/eval/README.md#recorded-result-june-29-2026)).
- [Nutrition v2](../nutrition/README.md) — model selection, held-out results and [Modal serving](../nutrition/serve/README.md).
- [Nutrition v2 plan](./nutrition-model-v2-plan.md) — research plan and evaluation scope.
- [Supabase operations](./supabase-operations.md) — database access, migrations, and operational limits.
- [Dependency updates](./dependency-updates.md) — Dependabot policy, security advisories, [RAG production and test locks](./dependency-updates.md#rag-dependency-locks), and the Nutrition CI lock.

## Repository layout

| Area | Role | Key paths |
| --- | --- | --- |
| Production web app | Next.js 16 frontend, server actions, AI clients, Supabase migrations & DB tests | `web/app/`, `web/components/`, `web/hooks/`, `web/lib/ai/`, `web/supabase/` |
| RAG service (optional in production) | FastAPI retrieval & chat service (`app/ingest/` holds reusable library helpers) | `rag/app/`, `rag/backend_api.py` |
| Nutrition v2 serving (not called by the web app) | Modal vLLM + BGE embedding worker (`serve.p6_modal`) | `nutrition/serve/p6_modal.py`, `nutrition/serve/p6_embed.py` |
| Shared nutrition inference infrastructure | Used by both `serve.p6_modal` (`pipeline.retrieve.Retriever`, `pipeline.inference.predict`, `data.foods.BUILD_DIR`) and offline ML workflows | `nutrition/pipeline/`, `nutrition/data/foods.py` |
| Offline ML workflows, CLIs & historical research | Catalog building, training, ingest/maintenance CLIs, and non-deployed Modal research runners | `nutrition/{common,train}/`, remaining `nutrition/data/`, `nutrition/serve/{bakeoff_modal,r8_*}.py`, `rag/scripts/` |
| Evaluation & archives | Offline harnesses, aggregate reports, historical UI design docs | `web/lib/ai/eval/`, `nutrition/eval/`, `rag/eval/`, `docs/archive/` |

## Evaluation and ML workflow

- [Nutrition quality on held-out phrases](../nutrition/eval/results/r6-5-test.md) — paired comparison of v1, the USDA pipeline and direct Gemini estimates.
- [Inference engineering case study](../nutrition/eval/results/r8-systems-review.md) — the speed and quality trade-off, token alignment and the prefix-cache experiment.
- [Evaluation evidence & reproduction guide](./evaluation.md) — summary table, Quick Log tracked-results inventory, RAG/Agent harness map, and scoped verification commands.
- [Quick Log evaluation](./quick-log-eval.md) — parser intent, nutrition fallback, replay methodology, aggregate results, and known limitations.
- [RAG evaluation guide](../rag/eval/README.md) — retrieval and answer evaluation workflow.
- [Coach evaluation results](./coach-eval-results.md) — the second comparison (December 24, 2026), the first one, and their limits. [The suite](./coach-eval-suite.md) and [the planned test with and without research](./coach-research-eval.md).
- [Coach safety checks](./coach-safety-checks.md) — risky questions to try by hand after a prompt or model change.
- [AI logging metric definitions](./ai-logging-metrics.md) — measurement definitions for future logging validation.
- [Mobile usability test kit](./mobile-usability-test.md) — small-sample phone test procedure.

From `web/`, run `npm ci` to install dependencies, and `npm run test:db` to run transactional checks against an embedded temporary PostgreSQL instance without Supabase credentials. These checks do not recreate hosted database state. The repository cannot rebuild the deployed database from zero. Do not replay migration history against a deployed database. See [Supabase operations](./supabase-operations.md).

**Evaluation isolation boundary:** `npm run eval:quicklog -- --subset` replays recorded outputs locally without model API calls, but it reads the combined frozen `quick-log-cases.json` file before filtering by split, so it is a local diagnostic rather than an isolated CI check. In GitHub Actions, `.github/workflows/web-ci.yml` excludes `lib/ai/eval/__tests__/quick-log-scoring.test.ts` for the same reason, and `.github/workflows/nutrition-ci.yml` uses sparse checkout to omit `nutrition/eval/{sets,drafts,results}/`. See [Evaluation evidence & boundaries](./evaluation.md#evidence-types--boundaries).

## UI design archive

- Dashboard redesign: [plan](./archive/2026-07-ui/dashboard-redesign-plan.md), [design](./archive/2026-07-ui/dashboard-redesign-design.md)
- Phone UX fixes: [plan](./archive/2026-07-ui/phone-ux-fixes-plan.md), [design](./archive/2026-07-ui/phone-ux-fixes-design.md)
