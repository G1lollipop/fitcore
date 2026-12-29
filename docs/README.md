# Documentation

## Start here

- [README](../README.md): what FitCore is, with the main results.
- [Project overview](./project-overview.md): everything that was built, tried and measured, with status and evidence.
- [Demo guide](./demo.md): what to try in the live app in one minute.
- [Development guide](../DEVELOPMENT.md): setup, environment variables, tests, deployment, problems.
- [AGENTS.md](../AGENTS.md): product rules, and the list of guides to each area of the code with the parts that surprise people.

## Product

- [Web app](../web/README.md): how a request travels through the app.
- [AI logging metrics](./ai-logging-metrics.md): the events the app sends, and what they cannot show.
- [Mobile usability test](./mobile-usability-test.md): a script for five participants. Not run yet.

## AI and evaluation

- [Evaluation guide](./evaluation.md): **what was measured, how, and the limits.** The best place to go deeper.
- [AI modules](../web/lib/ai/README.md): the files behind Quick Log, meal photos and the coach.
- **Quick Log:** [evaluation](./quick-log-eval.md).
- **Coach:** [results](./coach-eval-results.md) · [suite and rules](./coach-eval-suite.md) · [test with and without research](./coach-research-eval.md) · [safety questions to try by hand](./coach-safety-checks.md)
- **Research search:** [**RAG experiments: results on one page**](./rag-results.md) · [their full record](./rag-improvement.md) · [the second series: 36 settings and their combination](./rag-experiments-2.md) · [how the coach searches inside the app](./research-index.md) · [a larger knowledge base: lists and cost](./kb-expansion.md) · [sources and licences](../web/research-index/SOURCES.md) · [knowledge base and former Python service](../rag/README.md) · [its evaluation](../rag/eval/README.md)
- **Nutrition model research:** [overview and results](../nutrition/README.md) · [model card](../nutrition/MODEL_CARD.md) · [training data](../nutrition/DATASHEET.md) · [serving](../nutrition/serve/README.md) · [inference case study](../nutrition/eval/results/r8-systems-review.md)

## Operations

- [Supabase operations](./supabase-operations.md): access, migrations, checks. **Read it before any database change.**
- [Dependency updates](./dependency-updates.md): Dependabot, security advisories, Python locks.

## Archive

- [Finished plans](./archive/README.md): the nutrition v2 plan and the July 2026 redesign.

## Where the code is

| Folder | What it holds | Used by the live app |
| --- | --- | --- |
| `web/` | Next.js app, server actions, AI modules, research index, Supabase migrations and database tests | Yes |
| `rag/` | Scripts for the knowledge base: collecting, ingestion, retrieval evaluation and reranker training | No. The index in `web/` is built from its knowledge base. |
| `nutrition/` | Nutrition model research: USDA data, training, evaluation, serving on Modal | No |
