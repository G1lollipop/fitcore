# Documentation index

## Project guides

- [Development guide](../DEVELOPMENT.md) — local setup, architecture, environment variables, API contracts, deployment, and troubleshooting.
- [Frontend guide](../web/README.md) — Next.js app structure and development commands.
- [RAG service guide](../rag/README.md) — retrieval service setup, ingestion, and evaluation entry points.
- [RAG reranker training](../rag/training/) — reranker training workflow with a hard-negative mining script.
- [Nutrition v2 research entry point](../nutrition/README.md) — in-progress model research. Production still uses the v1 Modal endpoint.
- [Nutrition v2 plan](./nutrition-model-v2-plan.md) — research plan and evaluation scope.
- [Supabase operations](./supabase-operations.md) — database access, migrations, and operational limits.

## Evaluation and ML workflow

- [Evaluation evidence & reproduction guide](./evaluation.md) — interviewer summary table, Quick Log tracked-results inventory, RAG/Agent harness map, and scoped verification commands.
- [Quick Log evaluation](./quick-log-eval.md) — parser intent, nutrition fallback, replay methodology, aggregate results, and known limitations.
- [RAG evaluation guide](../rag/eval/README.md) — retrieval and answer evaluation workflow.
- [AI logging metric definitions](./ai-logging-metrics.md) — measurement definitions for future logging validation.
- [Mobile usability test kit](./mobile-usability-test.md) — small-sample phone test procedure.

From `web/`, run `npm ci` to install dependencies. Then `npm run eval:quicklog -- --subset` replays recorded outputs without model API calls, and `npm run test:db` runs transactional checks against an embedded temporary PostgreSQL instance without Supabase credentials. These checks do not recreate hosted database state. The repository cannot rebuild the deployed database from zero. Do not replay migration history against a deployed database. See [Supabase operations](./supabase-operations.md).

## UI design archive

- Dashboard redesign: [plan](./archive/2026-07-ui/dashboard-redesign-plan.md), [design](./archive/2026-07-ui/dashboard-redesign-design.md)
- Phone UX fixes: [plan](./archive/2026-07-ui/phone-ux-fixes-plan.md), [design](./archive/2026-07-ui/phone-ux-fixes-design.md)
